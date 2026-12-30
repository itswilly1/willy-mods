import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.js';
import { MODEL } from './openai.js';

// USD per million tokens for MODEL: developers.openai.com/api/docs/pricing, checked on 2026-12-30.
const TEXT_IN = 5;
const IMAGE_IN = 8;
const IMAGE_OUT = 30;

// Official estimate, output only: [square, portrait or landscape].
const OUTPUT_ESTIMATE = {
  low: [0.02472, 0.01992],
  medium: [0.04347, 0.03396],
  high: [0.05268, 0.04116],
};
// OpenAI does not publish how many tokens a reference image uses on this model. High on purpose.
const TOKENS_PER_REFERENCE = 6_500;

const HEADER = 'data_hora,id,ferramenta,arquivo,modelo,tamanho,qualidade,tokens_texto,tokens_imagem,tokens_saida,custo_usd,origem_do_custo\n';
const COLUMNS = HEADER.trim().split(',');

/** What an image should cost, before it is made. Used to reserve room under the daily ceiling. */
export function estimateCost({ prompt, size, quality, references = 0 }) {
  const [square, other] = OUTPUT_ESTIMATE[quality];
  const output = size === '1024x1024' ? square : other;
  const input = ((prompt.length / 3) * TEXT_IN + references * TOKENS_PER_REFERENCE * IMAGE_IN) / 1_000_000;
  return output + input;
}

/** Real cost from the tokens in the response, or null if they are missing. */
export function costFromUsage(usage) {
  const text = usage?.input_tokens_details?.text_tokens;
  const image = usage?.input_tokens_details?.image_tokens;
  const output = usage?.output_tokens;
  if (![text, image, output].every(Number.isFinite)) return null;
  return (text * TEXT_IN + image * IMAGE_IN + output * IMAGE_OUT) / 1_000_000;
}

export const formatUsd = (value, digits = 2) => `US$ ${value.toFixed(digits).replace('.', ',')}`;

/** Local time with offset, so the first 10 characters are the local day. */
export function localTimestamp(date) {
  const offset = -date.getTimezoneOffset();
  const pad = (n) => String(Math.abs(Math.trunc(n))).padStart(2, '0');
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 19);
  return `${local}${offset < 0 ? '-' : '+'}${pad(offset / 60)}:${pad(offset % 60)}`;
}

export const ledgerPath = (dataDir) => path.join(dataDir, 'gastos.csv');
export const configPath = (dataDir) => path.join(dataDir, 'config.json');

const quote = (value) => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

function parseLine(line) {
  const cells = [];
  for (const [, quoted, plain] of line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)) {
    cells.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
  }
  return cells;
}

export async function recordCost(dataDir, { date, job, usage, cost, estimated }) {
  const file = ledgerPath(dataDir);
  await writeFile(file, HEADER, { flag: 'wx', mode: 0o600 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const row = [
    localTimestamp(date), job.id, job.tool, job.file && path.basename(job.file), MODEL, job.size, job.quality,
    usage?.input_tokens_details?.text_tokens, usage?.input_tokens_details?.image_tokens, usage?.output_tokens,
    cost.toFixed(6), estimated ? 'estimativa' : 'tokens',
  ];
  await appendFile(file, `${row.map(quote).join(',')}\n`);
}

/** Totals for the local day and month of `date`. Refuses to guess if the CSV is damaged. */
export async function readTotals(dataDir, date) {
  const file = ledgerPath(dataDir);
  const text = await readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return HEADER;
    throw error;
  });
  const today = localTimestamp(date).slice(0, 10);
  const totals = { today: { usd: 0, count: 0 }, month: { usd: 0, count: 0 }, estimated: 0 };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (index === 0 || !line.trim()) continue;
    const cells = parseLine(line);
    const usd = Number(cells[COLUMNS.indexOf('custo_usd')] || NaN);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(cells[0]) || !Number.isFinite(usd) || usd < 0) {
      throw new UserError(
        `Não consegui ler a linha ${index + 1} de ${file}, então não sei quanto já foi gasto. Corrija essa linha e tente de novo.`,
      );
    }
    if (cells[0].slice(0, 7) !== today.slice(0, 7)) continue;
    totals.month.usd += usd;
    totals.month.count += 1;
    if (cells[COLUMNS.indexOf('origem_do_custo')] === 'estimativa') totals.estimated += usd;
    if (cells[0].slice(0, 10) !== today) continue;
    totals.today.usd += usd;
    totals.today.count += 1;
  }
  return totals;
}

/** Read on every call, so a new ceiling applies without restarting. */
export async function readDailyCeiling(dataDir) {
  const file = configPath(dataDir);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await writeFile(file, `${JSON.stringify({ teto_diario_usd: 2 }, null, 2)}\n`, { flag: 'wx', mode: 0o600 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  let ceiling;
  try {
    ceiling = JSON.parse(await readFile(file, 'utf8')).teto_diario_usd;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (typeof ceiling !== 'number' || !Number.isFinite(ceiling) || ceiling < 0) {
    throw new UserError(`O teto diário em ${file} está inválido. Deixe o arquivo assim: {"teto_diario_usd": 2}`);
  }
  return ceiling;
}
