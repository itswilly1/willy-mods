import { constants } from 'node:fs';
import { access, mkdir, open, readFile, realpath, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_NAME = 100;

/** Turns what the user typed into a safe file name, without extension. */
export function cleanName(name) {
  const clean = [...name.normalize('NFC')
    .replace(/\.(png|jpe?g|webp)$/i, '')
    .replace(/[/\\:\p{Cc}\p{Cf}]+/gu, '-')
    .replace(/^[\s.-]+/, '')]
    .slice(0, MAX_NAME)
    .join('')
    .replace(/[\s.-]+$/, '');
  if (!clean) throw new UserError('O nome_do_arquivo ficou vazio. Use letras ou números, como "topo de bolo safari".');
  return clean;
}

export async function prepareFolder(dir) {
  await mkdir(dir, { recursive: true });
  await access(dir, constants.W_OK);
}

/** Saves without ever overwriting: "nome.png", "nome 2.png", "nome 3.png"... */
export async function saveNew(dir, name, data) {
  for (let number = 1; ; number += 1) {
    const file = path.join(dir, number === 1 ? `${name}.png` : `${name} ${number}.png`);
    let handle;
    try {
      handle = await open(file, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    try {
      await handle.writeFile(data);
      return file;
    } catch (error) {
      await rm(file, { force: true });
      throw error;
    } finally {
      await handle.close();
    }
  }
}

/** Follows symbolic links and refuses anything that ends up outside the allowed folders. */
export async function resolveAllowed(input, roots) {
  const typed = input.trim().replace(/^~(?=\/)/, os.homedir());
  if (!path.isAbsolute(typed)) {
    throw new UserError(`Use o caminho completo da imagem, começando com / ou ~/. Recebi: ${input}`);
  }
  const real = await realpath(typed).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      throw new UserError(`Não achei o arquivo ${typed}. Confira o caminho: no Finder, Option + botão direito > Copiar como Nome do Caminho.`);
    }
    throw error;
  });
  for (const root of roots) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot && real.normalize('NFC').startsWith(`${realRoot.normalize('NFC')}${path.sep}`)) return real;
  }
  throw new UserError(`Só posso ler imagens dentro de ${roots.join(' ou ')}. Copie o arquivo para uma dessas pastas. Recusado: ${typed}`);
}

function identify(data) {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return ['image/jpeg', 'jpg'];
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

/** Checks the content, not the extension, so a document renamed to .png is never sent. */
export async function readImage(input, roots) {
  const file = await resolveAllowed(input, roots);
  const info = await stat(file);
  if (!info.isFile()) throw new UserError(`${file} não é um arquivo de imagem. Passe o caminho de um PNG, JPEG ou WebP.`);
  if (info.size > MAX_BYTES) throw new UserError(`${file} passa de 50 MB. Reduza a imagem e tente de novo.`);
  const data = await readFile(file);
  const kind = identify(data);
  if (!kind) {
    throw new UserError(`${file} não é PNG, JPEG nem WebP. Se for HEIC do iPhone, abra na Pré-Visualização e use Arquivo > Exportar > JPEG.`);
  }
  return { file, data, mimeType: kind[0], extension: kind[1] };
}
