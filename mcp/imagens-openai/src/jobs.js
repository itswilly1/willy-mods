import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { formatUsd, configPath, readDailyCeiling, readTotals, recordCost } from './costs.js';
import { UserError } from './errors.js';
import { TIMEOUT_MS } from './openai.js';

const ID = /^img-\d{8}-[0-9a-f]{6}$/;
const LOCK_STALE_MS = 10_000;
// Past the API timeout plus the time to save, nobody is working on it anymore.
const ABANDONED_MS = TIMEOUT_MS + 60_000;

export const isJobId = (text) => ID.test(text);

/**
 * Jobs live on disk because the Claude app may run more than one copy of this server,
 * and all of them share the same daily ceiling.
 */
export class Jobs {
  constructor({ dataDir, now }) {
    this.dataDir = dataDir;
    this.dir = path.join(dataDir, 'pedidos');
    this.now = now;
  }

  /** Registers the job and reserves its estimated cost, or refuses if it would pass the ceiling. */
  async start({ tool, size, quality, estimate }) {
    const ceiling = await readDailyCeiling(this.dataDir);
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    return this.#locked(async () => {
      const reserved = await this.#settleAbandoned();
      const { today } = await readTotals(this.dataDir, this.now());
      if (today.usd + reserved + estimate > ceiling) {
        throw new UserError(
          `Não gerei: passaria do teto de ${formatUsd(ceiling)} por dia. Hoje já foram ${formatUsd(today.usd)}` +
            (reserved ? `, mais ${formatUsd(reserved)} em andamento` : '') +
            `, e esta imagem custaria cerca de ${formatUsd(estimate, 3)}. ` +
            `Espere até amanhã, use uma qualidade menor ou aumente teto_diario_usd em ${configPath(this.dataDir)}.`,
        );
      }
      const date = this.now();
      const job = {
        id: `img-${date.toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(3).toString('hex')}`,
        status: 'gerando', tool, size, quality, estimate, pid: process.pid, startedAt: date.toISOString(),
      };
      await this.#write(job);
      return job;
    });
  }

  /** Closes the job and records its cost in the same step. */
  async finish(job, { usage, estimated = false, ...result }) {
    const finished = { ...job, ...result, estimated, finishedAt: this.now().toISOString() };
    await this.#locked(async () => {
      if (finished.cost > 0) {
        await recordCost(this.dataDir, { date: this.now(), job: finished, usage, cost: finished.cost, estimated });
      }
      await this.#write(finished);
    });
    return finished;
  }

  async get(id) {
    if (!isJobId(id)) throw new UserError(`O id "${id}" não é válido. Use o id que a geração devolveu, como img-20261230-a1b2c3.`);
    const job = await this.#read(id);
    if (!job) throw new UserError(`Não achei o pedido ${id}. Confira o id ou passe o caminho da imagem.`);
    if (!this.#isAbandoned(job)) return job;
    await this.#locked(() => this.#settleAbandoned());
    return this.#read(id);
  }

  async totals() {
    if (!(await stat(this.dir).catch(() => null))) return { ...(await readTotals(this.dataDir, this.now())), reserved: 0 };
    return this.#locked(async () => {
      const reserved = await this.#settleAbandoned();
      return { ...(await readTotals(this.dataDir, this.now())), reserved };
    });
  }

  #isAbandoned(job) {
    if (job.status !== 'gerando') return false;
    if (this.now() - new Date(job.startedAt) > ABANDONED_MS) return true;
    try {
      process.kill(job.pid, 0);
      return false;
    } catch (error) {
      return error.code === 'ESRCH';
    }
  }

  /** Closes jobs whose server died, counting them as charged. Returns the USD still reserved. */
  async #settleAbandoned() {
    let reserved = 0;
    for (const name of await readdir(this.dir)) {
      const id = path.basename(name, '.json');
      const job = isJobId(id) ? await this.#read(id) : null;
      if (job?.status !== 'gerando') continue;
      if (!this.#isAbandoned(job)) {
        reserved += job.estimate;
        continue;
      }
      const error =
        'A geração parou porque o app do Claude fechou antes de ela terminar. A OpenAI pode ter cobrado, ' +
        `então contei ${formatUsd(job.estimate, 3)} (estimativa) nos gastos. Peça a imagem de novo.`;
      const closed = { ...job, status: 'erro', error, cost: job.estimate, estimated: true, finishedAt: this.now().toISOString() };
      await recordCost(this.dataDir, { date: new Date(job.startedAt), job: closed, cost: job.estimate, estimated: true });
      await this.#write(closed);
    }
    return reserved;
  }

  async #read(id) {
    try {
      return JSON.parse(await readFile(path.join(this.dir, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async #write(job) {
    const file = path.join(this.dir, `${job.id}.json`);
    await writeFile(`${file}.tmp`, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  }

  /** mkdir is atomic, so it works as a lock between processes. */
  async #locked(action) {
    const lock = path.join(this.dataDir, 'trava');
    for (;;) {
      try {
        await mkdir(lock);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const info = await stat(lock).catch(() => null);
      if (info && Date.now() - info.mtimeMs > LOCK_STALE_MS) await rmdir(lock).catch(() => {});
      else await sleep(25);
    }
    try {
      return await action();
    } finally {
      await rmdir(lock).catch(() => {});
    }
  }
}
