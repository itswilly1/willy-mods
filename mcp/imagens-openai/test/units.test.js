import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { costFromUsage, estimateCost, localTimestamp, readDailyCeiling, readTotals, recordCost } from '../src/costs.js';
import { redact } from '../src/errors.js';
import { cleanName, saveNew } from '../src/files.js';
import { requestImage } from '../src/openai.js';
import { FAKE_KEY, USAGE, USAGE_COST, makeHome, removeHomes } from './helpers.js';

after(removeHomes);

test('cleanName keeps accents and removes anything that could leave the folder', () => {
  assert.equal(cleanName('topo de bolo ação.png'), 'topo de bolo ação');
  assert.equal(cleanName('../../etc/passwd'), 'etc-passwd');
  assert.equal(cleanName('/Users/x:y\u0000z'), 'Users-x-y-z');
  assert.equal(cleanName('a'.repeat(500)).length, 100);
  assert.throws(() => cleanName('../..'), /ficou vazio/);
  assert.throws(() => cleanName('.png'), /ficou vazio/);
});

test('saveNew numbers instead of overwriting, even with simultaneous saves', async () => {
  const { party } = await makeHome();
  const files = await Promise.all(['a', 'b', 'c', 'd'].map((data) => saveNew(party, 'bolo', data)));
  assert.equal(new Set(files).size, 4);
  assert.deepEqual((await readdir(party)).sort(), ['bolo 2.png', 'bolo 3.png', 'bolo 4.png', 'bolo.png']);
  assert.deepEqual((await Promise.all(files.map((file) => readFile(file, 'utf8')))), ['a', 'b', 'c', 'd']);
});

test('cost comes from the tokens in the response', () => {
  assert.equal(costFromUsage(USAGE).toFixed(6), USAGE_COST.toFixed(6));
  assert.equal(costFromUsage(undefined), null);
  assert.equal(costFromUsage({ output_tokens: 5 }), null);
  assert.ok(estimateCost({ prompt: 'x', size: '1024x1024', quality: 'low' }) >= 0.02472);
});

test('totals separate today, this month and other months', async () => {
  const { dataDir } = await makeHome();
  await mkdir(dataDir);
  const now = new Date(2026, 11, 30, 0, 30);
  const job = { id: 'img-20261230-aaaaaa', tool: 'gerar_imagem', file: '/x/bolo, "azul".png', size: '1024x1024', quality: 'low' };
  const add = (date, cost, estimated = false) => recordCost(dataDir, { date, job, usage: USAGE, cost, estimated });
  await add(new Date(2026, 10, 30, 12), 5);
  await add(new Date(2026, 11, 29, 23, 59), 0.5, true);
  await add(new Date(2026, 11, 30, 0, 1), 0.25);
  const totals = await readTotals(dataDir, now);
  assert.deepEqual(totals, { today: { usd: 0.25, count: 1 }, month: { usd: 0.75, count: 2 }, estimated: 0.5 });
  assert.match(localTimestamp(now), /^2026-12-30T00:30:00[+-]\d\d:\d\d$/);
});

test('a damaged CSV or config stops the spending instead of being ignored', async () => {
  const { dataDir } = await makeHome();
  assert.equal(await readDailyCeiling(dataDir), 2);
  await writeFile(path.join(dataDir, 'config.json'), '{"teto_diario_usd": "dois"}');
  await assert.rejects(readDailyCeiling(dataDir), /teto diário .* inválido/);
  await writeFile(path.join(dataDir, 'gastos.csv'), 'data_hora;custo\n2026-12-30T10:00:00-03:00;0,5\n');
  await assert.rejects(readTotals(dataDir, new Date()), /linha 2/);
});

test('API errors come in Portuguese, without the key, and say if they may be charged', async () => {
  const params = { prompt: 'x', size: '1024x1024', quality: 'low', background: 'auto', references: [] };
  const answer = (status, error) => async () => new Response(JSON.stringify({ error }), { status });
  const cases = [
    [answer(401, { message: `Incorrect API key provided: ${FAKE_KEY}` }), /recusou a chave/, false],
    [answer(429, { code: 'insufficient_quota' }), /sem crédito/, false],
    [answer(429, {}), /Espere um minuto/, false],
    [answer(403, { message: 'verify' }), /Verifique a organização/, false],
    [answer(404, { code: 'model_not_found' }), /não está disponível/, false],
    [answer(400, { code: 'moderation_blocked' }), /filtro de segurança/, false],
    [answer(503, {}), /erro 503/, false],
    [async () => new Response('<html>', { status: 502 }), /erro 502/, false],
    [async () => { throw new DOMException('late', 'TimeoutError'); }, /não respondeu/, true],
    [async () => new Response('{}', { status: 200 }), /sem a imagem/, true],
  ];
  for (const [fetch, message, mayBeCharged] of cases) {
    await assert.rejects(requestImage(params, { key: FAKE_KEY, fetch }), (error) => {
      assert.match(error.message, message);
      assert.equal(error.mayBeCharged, mayBeCharged);
      assert.ok(!error.message.includes('FAKE'));
      return true;
    });
  }
  assert.equal(redact(`a ${FAKE_KEY} b`), 'a sk-[oculta] b');
});
