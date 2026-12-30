import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SIPS = '/usr/bin/sips';

export const MAX_SIDE = 1024;
export const MAX_BYTES = 700_000;

/** JPEG preview made by macOS itself (sips): at most 1024 px and under 700 KB. */
export async function makePreview(file) {
  const { stdout } = await run(SIPS, ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  const sides = [...stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((match) => Number(match[1]));
  if (sides.length !== 2) throw new Error('sips could not read the image');
  // sips would enlarge a small image, so the target never passes the original.
  let side = Math.min(MAX_SIDE, Math.max(...sides));

  const dir = await mkdtemp(path.join(os.tmpdir(), 'imagens-openai-'));
  try {
    const out = path.join(dir, 'preview.jpg');
    for (;;) {
      for (const quality of [85, 70, 50]) {
        await run(SIPS, ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), '-Z', String(side), file, '--out', out]);
        const data = await readFile(out);
        if (data.length < MAX_BYTES) return data;
      }
      side = Math.round(side * 0.75);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
