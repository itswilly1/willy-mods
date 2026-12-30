import { appendFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

export const FAKE_KEY = 'sk-proj-FAKEfakeFAKEfakeFAKEfake1234567890';
export const USAGE = { input_tokens: 120, input_tokens_details: { text_tokens: 20, image_tokens: 100 }, output_tokens: 1000, total_tokens: 1120 };
// 20 * 5 + 100 * 8 + 1000 * 30, per million.
export const USAGE_COST = 0.0309;

/** A real PNG of random noise, the worst case for the JPEG preview. */
export function noisePng(width, height) {
  const row = width * 3 + 1;
  const pixels = randomBytes(row * height);
  for (let y = 0; y < height; y += 1) pixels[y * row] = 0;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    const sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const homes = [];
export const removeHomes = () => Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })));

export async function makeHome() {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'imagens-openai-test-')));
  homes.push(home);
  const places = {
    home,
    dataDir: path.join(home, 'data'),
    documents: path.join(home, 'Documents', 'Tresdezim'),
    party: path.join(home, 'Desktop', 'Festa'),
  };
  places.outputDir = path.join(places.documents, 'Kits de aniversário', 'Imagens OpenAI');
  await mkdir(places.documents, { recursive: true });
  await mkdir(places.party, { recursive: true });
  return places;
}

export function testEnvironment(places, overrides = {}) {
  return {
    dataDir: places.dataDir,
    outputDir: places.outputDir,
    allowedRoots: [places.documents, places.party],
    readKey: async () => FAKE_KEY,
    fetch: fakeOpenAI(path.join(places.home, 'calls.jsonl')),
    waitMs: 1_500,
    pollMs: 100,
    now: () => new Date(),
    ...overrides,
  };
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'x-request-id': 'req_test' } });

/** Stands in for the OpenAI API. Words in the prompt choose what happens. */
export function fakeOpenAI(log) {
  return async (url, { headers, body }) => {
    const form = body instanceof FormData ? body : null;
    const fields = form ? Object.fromEntries([...form].filter(([, value]) => typeof value === 'string')) : JSON.parse(body);
    const files = form ? form.getAll('image[]').map(({ name, type, size }) => ({ name, type, size })) : [];
    appendFileSync(log, `${JSON.stringify({ url, fields, files, authorized: headers.Authorization === `Bearer ${FAKE_KEY}` })}\n`);
    const { prompt } = fields;
    const delay = /demora (\d+)/.exec(prompt);
    if (delay) await new Promise((resolve) => setTimeout(resolve, Number(delay[1])));
    if (prompt.includes('chave recusada')) return json(401, { error: { code: 'invalid_api_key', message: `Incorrect API key provided: ${FAKE_KEY}` } });
    if (prompt.includes('bloqueado')) return json(400, { error: { code: 'moderation_blocked', message: `Rejected. ${FAKE_KEY}` } });
    if (prompt.includes('sem internet')) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    if (prompt.includes('conexão caiu')) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    const [width, height] = fields.size.split('x').map(Number);
    const usage = prompt.includes('sem tokens') ? undefined : USAGE;
    return json(200, { data: [{ b64_json: noisePng(width, height).toString('base64') }], usage });
  };
}
