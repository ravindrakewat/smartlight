/**
 * Turns the OAuth server on for oauth.test.ts only. Imported before anything that
 * loads src/config/env.ts; each test file gets its own module graph in Vitest.
 * Keys are generated per run and never leave memory.
 */
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const TEST_SIGNING_KID = randomUUID();
export const TEST_ISSUER = 'http://localhost:3001/api/oauth';
export const TEST_MCP_RESOURCE = 'http://localhost:4100/mcp';
export const TEST_MCP_CLIENT_SECRET = randomBytes(32).toString('base64url');

process.env.OAUTH_ENABLED = 'true';
process.env.OAUTH_ISSUER = TEST_ISSUER;
process.env.OAUTH_MCP_RESOURCE = TEST_MCP_RESOURCE;
process.env.OAUTH_JWKS = JSON.stringify({
  keys: [
    { ...privateKey.export({ format: 'jwk' }), kid: TEST_SIGNING_KID, alg: 'ES256', use: 'sig' },
  ],
});
process.env.OAUTH_COOKIE_KEYS = randomBytes(32).toString('base64url');
process.env.OAUTH_MCP_CLIENT_SECRET = TEST_MCP_CLIENT_SECRET;
