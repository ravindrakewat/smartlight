import { createApp } from './app.js';
import { parseMcpEnv } from './config/env.js';
import { logger } from './logger.js';

const env = parseMcpEnv();
const app = createApp(env);

const server = app.listen(env.MCP_PORT, env.MCP_HOST, () => {
  logger.info('MCP server started', {
    port: env.MCP_PORT,
    endpoint: env.MCP_PUBLIC_URL,
    issuer: env.OAUTH_ISSUER,
    environment: env.NODE_ENV,
  });
});

function shutdown(signal: string) {
  logger.info('shutting down', { signal });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
