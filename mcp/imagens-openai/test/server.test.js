import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { FAKE_KEY, makeHome, noisePng, removeHomes } from './helpers.js';

const SERVER = fileURLToPath(new URL('./fixture-server.js', import.meta.url));
const open = [];
after(async () => {
  await Promise.all(open.map((client) => client.close()));
  await removeHomes();
});

async function connect(places) {
  places ??= await makeHome();
  const transport = new StdioClientTransport({
    command: process.execPath, args: [SERVER], stderr: 'pipe', env: { FIXTURE_PLACES: JSON.stringify(places) },
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  let stderr = '';
  transport.stderr.on('data', (data) => { stderr += data; });
  await client.connect(transport);
  open.push(client);
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const image = result.content.find((block) => block.type === 'image');
    return { text: result.content[0].text, image, isError: Boolean(result.isError) };
  };
  return { places, client, transport, call, stderr: () => stderr };
}

const calls = async ({ home }) => (await readFile(path.join(home, 'calls.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
const csv = ({ dataDir }) => readFile(path.join(dataDir, 'gastos.csv'), 'utf8');
const base = { prompt: 'bolo de safari', nome_do_arquivo: 'bolo' };

/** Width and height from the JPEG itself. */
function jpegSize(data) {
  assert.equal(data.readUInt16BE(0), 0xffd8);
  for (let at = 2; ; at += 2 + data.readUInt16BE(at + 2)) {
    const marker = data[at + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)];
  }
}

// Each test has its own server and folders, so they can overlap.
describe('server', { concurrency: 4 }, () => {
  test('lists exactly the four tools', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ['gerar_imagem', 'editar_imagem', 'ver_imagem', 'gastos']);
    const { properties, required } = tools[0].inputSchema;
    assert.equal(properties.qualidade.default, 'medium');
    assert.deepEqual(properties.qualidade.enum, ['low', 'medium', 'high']);
    assert.deepEqual(properties.tamanho.enum, ['quadrada', 'retrato', 'paisagem']);
    assert.ok(required.includes('prompt') && required.includes('nome_do_arquivo'));
  });

  test('answers the older handshake and writes only JSON to stdout', async () => {
    const places = await makeHome();
    const child = spawn(process.execPath, [SERVER], { env: { FIXTURE_PLACES: JSON.stringify(places) } });
    let out = '';
    child.stdout.on('data', (data) => { out += data; });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } } })}\n`);
    while (!out.includes('\n')) await sleep(20);
    child.stdin.end();
    const code = await new Promise((resolve) => child.on('exit', resolve));
    const [message, ...rest] = out.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(message.result.protocolVersion, '2025-06-18');
    assert.equal(message.result.serverInfo.name, 'imagens-openai');
    assert.equal(rest.length, 0);
    assert.equal(code, 0);
  });

  test('generates, saves the original, returns a small preview and the real cost', async () => {
    const { places, call } = await connect();
    const first = await call('gerar_imagem', { ...base, tamanho: 'retrato', fundo_transparente: true });
    assert.equal(first.isError, false, first.text);
    assert.match(first.text, /Custo: US\$ 0,0309\n/);
    const file = path.join(places.outputDir, 'bolo.png');
    assert.ok(first.text.includes(file));
    assert.equal((await readFile(file)).readUInt32BE(20), 1536);

    const preview = Buffer.from(first.image.data, 'base64');
    assert.equal(first.image.mimeType, 'image/jpeg');
    assert.ok(preview.length < 700_000, `${preview.length} bytes`);
    assert.ok(Math.max(...jpegSize(preview)) <= 1024);

    const second = await call('gerar_imagem', base);
    assert.ok(second.text.includes(path.join(places.outputDir, 'bolo 2.png')));

    const [sent, other] = await calls(places);
    assert.equal(sent.url, 'https://api.openai.com/v1/images/generations');
    assert.ok(sent.authorized);
    assert.deepEqual(sent.fields, { model: 'gpt-image-2.6-sunburst', prompt: base.prompt, size: '1024x1536', quality: 'medium', background: 'transparent', output_format: 'png', n: 1 });
    assert.equal(other.fields.background, 'auto');

    const [header, row] = (await csv(places)).split('\n');
    assert.match(header, /^data_hora,id,/);
    assert.match(row, /,gerar_imagem,bolo\.png,gpt-image-2\.6-sunburst,1024x1536,medium,20,100,1000,0\.030900,tokens$/);
    assert.match((await call('gastos')).text, /Hoje: US\$ 0,06 de US\$ 2,00 \(2 pedidos\)\nMês: US\$ 0,06/);
  });

  test('a slow image returns an id and finishes in the background', async () => {
    const { call } = await connect();
    const started = await call('gerar_imagem', { ...base, prompt: 'demora 3000' });
    assert.equal(started.isError, false);
    assert.equal(started.image, undefined);
    const id = /id: (img-\S+)/.exec(started.text)[1];
    assert.match((await call('ver_imagem', { id_ou_caminho: id })).text, /^Gerando há \d+ s/);
    assert.match((await call('gastos')).text, /Em andamento: cerca de US\$ 0,04/);
    await sleep(2500);
    const done = await call('ver_imagem', { id_ou_caminho: id });
    assert.match(done.text, /^Imagem pronta/);
    assert.ok(done.image);
  });

  test('a slow failure shows up in ver_imagem', async () => {
    const { call } = await connect();
    const started = await call('gerar_imagem', { ...base, prompt: 'demora 2000 bloqueado' });
    await sleep(1200);
    const done = await call('ver_imagem', { id_ou_caminho: /id: (img-\S+)/.exec(started.text)[1] });
    assert.equal(done.isError, true);
    assert.match(done.text, /filtro de segurança[^]*nada foi cobrado/);
  });

  test('edits with references, sending neutral file names', async () => {
    const { places, call } = await connect();
    const photo = path.join(places.party, 'Ana 5 anos.png');
    await writeFile(photo, noisePng(64, 64));
    await symlink(photo, path.join(places.documents, 'atalho.png'));
    const result = await call('editar_imagem', { ...base, imagens_de_referencia: [photo, path.join(places.documents, 'atalho.png')] });
    assert.equal(result.isError, false, result.text);
    const [sent] = await calls(places);
    assert.equal(sent.url, 'https://api.openai.com/v1/images/edits');
    assert.deepEqual(sent.files.map(({ name, type }) => [name, type]), [['image.png', 'image/png'], ['image.png', 'image/png']]);
  });

  test('refuses to read outside the allowed folders, including through links', async () => {
    const { places, call } = await connect();
    const secret = path.join(places.home, 'secreta.png');
    await writeFile(secret, noisePng(8, 8));
    await symlink(secret, path.join(places.party, 'link.png'));
    await symlink(places.home, path.join(places.party, 'pasta'));
    await mkdir(`${places.party}-outra`);
    await copyFile(secret, path.join(`${places.party}-outra`, 'x.png'));
    await writeFile(path.join(places.party, 'nota.png'), 'isto é um texto');
    const attempts = [
      [secret, /Só posso ler/],
      [path.join(places.party, 'link.png'), /Só posso ler/],
      [path.join(places.party, 'pasta', 'secreta.png'), /Só posso ler/],
      [`${places.party}/../../secreta.png`, /Só posso ler/],
      [path.join(`${places.party}-outra`, 'x.png'), /Só posso ler/],
      [path.join(places.party, 'nota.png'), /não é PNG, JPEG nem WebP/],
      [path.join(places.party, 'nada.png'), /Não achei/],
      [places.party, /Só posso ler/],
    ];
    for (const [file, message] of attempts) {
      const edited = await call('editar_imagem', { ...base, imagens_de_referencia: [file] });
      assert.equal(edited.isError, true, file);
      assert.match(edited.text, message);
      const seen = await call('ver_imagem', { id_ou_caminho: file });
      assert.equal(seen.isError, true, file);
      assert.match(seen.text, message);
    }
    assert.equal((await calls(places)).length, 0);
  });

  test('ver_imagem shows a file by path without enlarging it', async () => {
    const { places, call } = await connect();
    const photo = path.join(places.party, 'pequena.png');
    await writeFile(photo, noisePng(300, 200));
    const seen = await call('ver_imagem', { id_ou_caminho: photo });
    assert.deepEqual(jpegSize(Buffer.from(seen.image.data, 'base64')), [300, 200]);
    assert.match((await call('ver_imagem', { id_ou_caminho: 'img-20260101-ffffff' })).text, /Não achei o pedido/);
    assert.match((await call('ver_imagem', { id_ou_caminho: '../../x' })).text, /não é um id nem um caminho/);
  });

  test('the daily ceiling refuses before calling OpenAI, and counts what is in progress', async () => {
    const { places, call } = await connect();
    await mkdir(places.dataDir);
    await writeFile(path.join(places.dataDir, 'config.json'), '{"teto_diario_usd": 0.1}');
    const results = await Promise.all([1, 2, 3, 4].map(() => call('gerar_imagem', { ...base, prompt: 'demora 500' })));
    assert.equal(results.filter((result) => !result.isError).length, 2);
    const refused = results.find((result) => result.isError);
    assert.match(refused.text, /teto de US\$ 0,10 por dia.*em andamento.*teto_diario_usd/);
    assert.equal((await calls(places)).length, 2);

    await writeFile(path.join(places.dataDir, 'config.json'), '{"teto_diario_usd": 0}');
    assert.match((await call('gerar_imagem', base)).text, /Não gerei/);
    assert.equal((await calls(places)).length, 2);
  });

  test('the key never leaves the server', async () => {
    const { places, call, stderr } = await connect();
    const texts = [];
    for (const prompt of ['chave recusada', 'bloqueado', 'sem internet', 'conexão caiu', 'bolo']) {
      texts.push((await call('gerar_imagem', { ...base, prompt })).text);
    }
    assert.match(texts[0], /recusou a chave/);
    assert.match(texts[2], /Nada foi cobrado/);
    assert.match(texts[3], /estimativa/);
    let everything = texts.join('\n') + stderr() + (await csv(places));
    for (const name of await readdir(path.join(places.dataDir, 'pedidos'))) {
      everything += await readFile(path.join(places.dataDir, 'pedidos', name), 'utf8');
    }
    assert.ok(!everything.includes(FAKE_KEY) && !everything.includes('FAKEfake'));
  });

  test('without tokens in the response the cost is an estimate, and says so', async () => {
    const { places, call } = await connect();
    assert.match((await call('gerar_imagem', { ...base, prompt: 'sem tokens' })).text, /US\$ 0,0435 \(estimativa/);
    assert.match(await csv(places), /,estimativa\n$/);
  });

  test('closing the app mid-generation still saves the image', async () => {
    const { places, client, call } = await connect();
    await call('gerar_imagem', { ...base, prompt: 'demora 2000' });
    await client.close();
    await sleep(1000);
    assert.deepEqual(await readdir(places.outputDir), ['bolo.png']);
    assert.match(await csv(places), /tokens\n$/);
  });

  test('a killed server leaves the job as an error and its estimate in the totals', async () => {
    const { places, transport, call } = await connect();
    const started = await call('gerar_imagem', { ...base, prompt: 'demora 60000' });
    process.kill(transport.pid, 'SIGKILL');
    await sleep(200);
    const again = await connect(places);
    const seen = await again.call('ver_imagem', { id_ou_caminho: /id: (img-\S+)/.exec(started.text)[1] });
    assert.equal(seen.isError, true);
    assert.match(seen.text, /app do Claude fechou/);
    assert.match((await again.call('gastos')).text, /Hoje: US\$ 0,04[^]*são estimativa/);
    assert.equal((await csv(places)).trim().split('\n').length, 2);
  });

  test('invalid arguments are explained in Portuguese', async () => {
    const { call } = await connect();
    for (const [args, message] of [
      [{ nome_do_arquivo: 'x' }, /Falta o prompt/],
      [{ ...base, qualidade: 'ultra' }, /qualidade precisa ser low, medium ou high/],
      [{ ...base, tamanho: '4k' }, /tamanho precisa ser quadrada/],
    ]) {
      const result = await call('gerar_imagem', args);
      assert.equal(result.isError, true);
      assert.match(result.text, message);
    }
    assert.match((await call('editar_imagem', { ...base, imagens_de_referencia: [] })).text, /pelo menos uma imagem/);
  });
});
