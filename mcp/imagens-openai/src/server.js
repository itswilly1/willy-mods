import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { configPath, costFromUsage, estimateCost, formatUsd, ledgerPath, readDailyCeiling } from './costs.js';
import { UserError, describe } from './errors.js';
import { cleanName, prepareFolder, readImage, saveNew } from './files.js';
import { Jobs, isJobId } from './jobs.js';
import { MODEL, requestImage } from './openai.js';
import { makePreview } from './preview.js';

const SIZES = { quadrada: '1024x1024', retrato: '1024x1536', paisagem: '1536x1024' };
const MAX_PROMPT = 32_000;
const MAX_REFERENCES = 16;

const INSTRUCTIONS =
  'Gera e edita imagens pela API da OpenAI. Cada imagem é cobrada na conta do usuário: faça só as que ele pediu, uma chamada por imagem. ' +
  'Se a resposta trouxer um id em vez da imagem, ela continua em segundo plano: chame ver_imagem com esse id, sem gerar de novo.';

const imageFields = {
  prompt: z
    .string({ error: 'Falta o prompt: descreva a imagem.' })
    .trim()
    .min(1, 'O prompt está vazio: descreva a imagem.')
    .max(MAX_PROMPT, `O prompt passa de ${MAX_PROMPT} caracteres. Encurte.`)
    .describe('O que a imagem deve mostrar: assunto, estilo, enquadramento, luz, cores e o que fica de fora. Texto da imagem vai entre aspas.'),
  nome_do_arquivo: z
    .string({ error: 'Falta o nome_do_arquivo, como "topo de bolo safari".' })
    .describe('Nome sem pasta e sem extensão. O arquivo é sempre PNG; se o nome já existir, recebe um número.'),
  tamanho: z
    .enum(Object.keys(SIZES), { error: 'tamanho precisa ser quadrada, retrato ou paisagem.' })
    .default('quadrada')
    .describe('quadrada (1024x1024), retrato (1024x1536) ou paisagem (1536x1024)'),
  qualidade: z
    .enum(['low', 'medium', 'high'], { error: 'qualidade precisa ser low, medium ou high.' })
    .default('medium')
    .describe('Custo aproximado por imagem: low US$ 0,02, medium US$ 0,04, high US$ 0,05'),
  fundo_transparente: z
    .boolean({ error: 'fundo_transparente precisa ser true ou false.' })
    .optional()
    .describe('true deixa o fundo transparente, false deixa opaco. Sem valor, o modelo decide.'),
};

const text = (value) => ({ type: 'text', text: value });
const failure = (message) => ({ content: [text(message)], isError: true });

async function withPreview(message, file) {
  try {
    const preview = await makePreview(file);
    return { content: [text(message), { type: 'image', data: preview.toString('base64'), mimeType: 'image/jpeg' }] };
  } catch {
    return { content: [text(`${message}\nNão consegui montar a prévia. Abra o arquivo no Finder; se ele mudou de lugar, use ver_imagem com o caminho novo.`)] };
  }
}

/** Turns any thrown error into a readable result. */
const guarded = (handler) => async (args) => {
  try {
    return await handler(args);
  } catch (error) {
    return failure(describe(error));
  }
};

export function createServer(environment) {
  const { dataDir, outputDir, allowedRoots, readKey, fetch, waitMs, pollMs, now } = environment;
  const jobs = new Jobs({ dataDir, now });

  const seconds = (job) => Math.max(0, Math.round((now() - new Date(job.startedAt)) / 1000));

  const costLine = (job) => {
    if (!job.cost) return 'Custo: nada foi cobrado.';
    return `Custo: ${formatUsd(job.cost, 4)}${job.estimated ? ' (estimativa: a OpenAI não informou os tokens)' : ''}`;
  };

  async function present(job) {
    if (job.status === 'gerando') {
      return {
        content: [text(`Gerando há ${seconds(job)} s. id: ${job.id}\nContinua em segundo plano, com o app do Claude aberto. Chame ver_imagem com esse id para ver o resultado.`)],
      };
    }
    if (job.status === 'erro') return failure(`${job.error}\n${costLine(job)}\nid: ${job.id}`);
    const lines = ['Imagem pronta.', `Arquivo: ${job.file}`, costLine(job), `id: ${job.id}`];
    if (job.transparent) lines.push('O fundo do arquivo é transparente; na prévia ele aparece branco.');
    if (job.warning) lines.push(job.warning);
    return withPreview(lines.join('\n'), job.file);
  }

  /** Runs to the end even if nobody is waiting. Never rejects. */
  async function produce(job, params, { key, name }) {
    let result;
    try {
      const { image, usage } = await requestImage(params, { key, fetch });
      const real = costFromUsage(usage);
      result = { usage, cost: real ?? job.estimate, estimated: real === null };
      result.file = await saveNew(outputDir, name, image).catch(async (error) => {
        // Already paid for, so keep it somewhere before giving up.
        result.warning = `Não consegui salvar na pasta de sempre (${describe(error)}) e guardei a imagem na pasta acima.`;
        const rescue = path.join(dataDir, 'recuperadas');
        await prepareFolder(rescue);
        return saveNew(rescue, name, image);
      });
      result.status = 'pronta';
      result.transparent = params.background === 'transparent';
    } catch (error) {
      const cost = result?.cost ?? (error.mayBeCharged ? job.estimate : 0);
      result = { ...result, status: 'erro', error: describe(error), cost, estimated: result?.estimated ?? cost > 0 };
    }
    try {
      return await jobs.finish(job, result);
    } catch (error) {
      console.error(`[imagens-openai] ${describe(error)}`);
      const { usage, ...rest } = result;
      return { ...job, ...rest, warning: `Não consegui gravar o gasto em ${ledgerPath(dataDir)}: ${describe(error)}` };
    }
  }

  async function makeImage(tool, args) {
    const name = cleanName(args.nome_do_arquivo);
    const references = [];
    for (const input of args.imagens_de_referencia ?? []) references.push(await readImage(input, allowedRoots));
    const params = {
      prompt: args.prompt,
      size: SIZES[args.tamanho],
      quality: args.qualidade,
      background: { true: 'transparent', false: 'opaque' }[args.fundo_transparente] ?? 'auto',
      references,
    };
    // Everything that can fail for free fails here, before the paid call.
    await prepareFolder(outputDir);
    const key = await readKey();
    const estimate = estimateCost({ ...params, references: references.length });
    const job = await jobs.start({ tool, size: params.size, quality: params.quality, estimate });

    const timer = new AbortController();
    const finished = await Promise.race([
      produce(job, params, { key, name }),
      sleep(waitMs, job, { signal: timer.signal, ref: false }).catch(() => job),
    ]);
    timer.abort();
    return present(finished);
  }

  const server = new McpServer({ name: 'imagens-openai', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'gerar_imagem',
    {
      title: 'Gerar imagem',
      description: `Cria uma imagem nova com ${MODEL} (OpenAI), salva o PNG no Mac e devolve o caminho, o custo e uma prévia. É cobrada. Se passar de 40 segundos, devolve um id para usar em ver_imagem.`,
      inputSchema: z.object(imageFields),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guarded((args) => makeImage('gerar_imagem', args)),
  );

  server.registerTool(
    'editar_imagem',
    {
      title: 'Editar imagem',
      description: `Cria uma imagem a partir de imagens de referência do Mac (${allowedRoots.join(' ou ')}), que são enviadas à OpenAI. Os originais não mudam. É cobrada. Se passar de 40 segundos, devolve um id para usar em ver_imagem.`,
      inputSchema: z.object({
        ...imageFields,
        imagens_de_referencia: z
          .array(z.string(), { error: 'imagens_de_referencia precisa ser uma lista de caminhos do Mac.' })
          .min(1, 'Passe pelo menos uma imagem de referência, ou use gerar_imagem.')
          .max(MAX_REFERENCES, `São no máximo ${MAX_REFERENCES} imagens de referência.`)
          .describe('Caminhos completos no Mac (PNG, JPEG ou WebP). Cada referência soma até uns US$ 0,05.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guarded((args) => makeImage('editar_imagem', args)),
  );

  server.registerTool(
    'ver_imagem',
    {
      title: 'Ver imagem',
      description: 'Mostra a prévia de uma imagem pelo id ou pelo caminho. Com um id, diz se ainda está gerando, se deu erro ou mostra o resultado. Não custa nada.',
      inputSchema: z.object({
        id_ou_caminho: z
          .string({ error: 'Falta o id_ou_caminho da imagem.' })
          .trim()
          .min(1, 'O id_ou_caminho está vazio.')
          .describe('O id devolvido pela geração (img-AAAAMMDD-xxxxxx) ou o caminho completo da imagem no Mac'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guarded(async ({ id_ou_caminho: target }) => {
      if (!isJobId(target) && !/^[~/]/.test(target)) {
        throw new UserError(`"${target}" não é um id nem um caminho completo. Use algo como img-20261230-a1b2c3 ou /Users/.../imagem.png.`);
      }
      if (!isJobId(target)) {
        const { file } = await readImage(target, allowedRoots);
        return withPreview(`Arquivo: ${file}`, file);
      }
      // Waits a little, so Claude does not ask again every second.
      const deadline = Date.now() + pollMs;
      let job = await jobs.get(target);
      while (job.status === 'gerando' && Date.now() < deadline) {
        await sleep(250);
        job = await jobs.get(target);
      }
      return present(job);
    }),
  );

  server.registerTool(
    'gastos',
    {
      title: 'Gastos',
      description: 'Total gasto hoje e no mês com este servidor, em US$, e quanto falta para o teto diário. Não custa nada.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guarded(async () => {
      const ceiling = await readDailyCeiling(dataDir);
      const { today, month, estimated, reserved } = await jobs.totals();
      const images = (count) => `${count} ${count === 1 ? 'pedido' : 'pedidos'}`;
      const lines = [
        `Hoje: ${formatUsd(today.usd)} de ${formatUsd(ceiling)} (${images(today.count)})`,
        `Mês: ${formatUsd(month.usd)} (${images(month.count)})`,
      ];
      if (reserved) lines.push(`Em andamento: cerca de ${formatUsd(reserved)}`);
      if (estimated) lines.push(`Do total do mês, ${formatUsd(estimated)} são estimativa, de pedidos sem resposta completa.`);
      lines.push(`Só conta o que passou por este servidor. Detalhes: ${ledgerPath(dataDir)}. Teto: ${configPath(dataDir)}`);
      return { content: [text(lines.join('\n'))] };
    }),
  );

  return server;
}
