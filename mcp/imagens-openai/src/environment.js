import os from 'node:os';
import path from 'node:path';
import { readKey } from './openai.js';

/** Everything that touches the outside world, so the tests can swap it. */
export function defaultEnvironment() {
  const home = os.homedir();
  const documents = path.join(home, 'Documents', 'Tresdezim');
  return {
    // Outside the project on purpose: nginx serves ~/Developer/web on port 8080.
    dataDir: path.join(home, 'Library', 'Application Support', 'imagens-openai'),
    outputDir: path.join(documents, 'Kits de aniversário', 'Imagens OpenAI'),
    allowedRoots: [documents, path.join(home, 'Desktop', 'Festa')],
    readKey,
    fetch: globalThis.fetch,
    waitMs: 40_000,
    pollMs: 20_000,
    now: () => new Date(),
  };
}
