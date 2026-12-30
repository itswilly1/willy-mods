import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { defaultEnvironment } from './environment.js';
import { createServer } from './server.js';

// stdout belongs to the MCP protocol: logs go to stderr only.
// When the app closes stdin, a running generation keeps the process alive until it is saved.
serveStdio(() => createServer(defaultEnvironment()));
