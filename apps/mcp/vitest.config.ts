import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      MCP_PUBLIC_URL: 'http://localhost:4100/mcp',
      OAUTH_ISSUER: 'http://localhost:3001/api/oauth',
      API_BASE_URL: 'http://api.test.invalid/api',
      MCP_CLIENT_SECRET: 'test-only-client-secret-of-sufficient-length',
      API_TIMEOUT_MS: '300',
    },
  },
});
