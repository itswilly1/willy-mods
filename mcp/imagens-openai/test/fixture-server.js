// The real server over real stdio, with OpenAI, the Keychain and the folders replaced.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../src/server.js';
import { testEnvironment } from './helpers.js';

const places = JSON.parse(process.env.FIXTURE_PLACES);
serveStdio(() => createServer(testEnvironment(places)));
