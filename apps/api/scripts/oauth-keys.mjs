#!/usr/bin/env node
/**
 * Generates the OAuth (MCP) secrets and writes them into .env files without
 * printing them:
 *
 *   node apps/api/scripts/oauth-keys.mjs --api apps/api/.env --mcp apps/mcp/.env
 *
 * - OAUTH_JWKS              ES256 private signing key (JWKS JSON)       → API
 * - OAUTH_COOKIE_KEYS       cookie signing key                          → API
 * - OAUTH_MCP_CLIENT_SECRET MCP server's client secret                  → API
 * - MCP_CLIENT_SECRET       the same client secret                      → MCP server
 *
 * Existing values are kept unless --rotate is given (rotating the signing key
 * signs every connected assistant out within 10 minutes; see MCP_SETUP.md).
 * For Render, run with --print-names to see which variables to set, then copy
 * the values from your local file yourself. Never paste them into chat.
 */
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const rotate = args.includes('--rotate');

if (args.includes('--print-names') || args.length === 0) {
  console.log('API service:  OAUTH_JWKS, OAUTH_COOKIE_KEYS, OAUTH_MCP_CLIENT_SECRET');
  console.log('MCP service:  MCP_CLIENT_SECRET (same value as OAUTH_MCP_CLIENT_SECRET)');
  console.log('Usage: node apps/api/scripts/oauth-keys.mjs --api <api .env> [--mcp <mcp .env>]');
  process.exit(0);
}

function readEnv(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function currentValue(text, key) {
  const line = text.split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1) : '';
}

function setValue(text, key, value) {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((entry) => entry.startsWith(`${key}=`));
  if (index >= 0) {
    lines[index] = `${key}=${value}`;
    return lines.join('\n');
  }
  const trimmed = text.replace(/\s*$/, '');
  return `${trimmed}${trimmed ? '\n' : ''}${key}=${value}\n`;
}

function newJwks() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return JSON.stringify({ keys: [{ ...jwk, kid: randomUUID(), alg: 'ES256', use: 'sig' }] });
}

const apiPath = option('--api');
const mcpPath = option('--mcp');
if (!apiPath) {
  console.error('--api <path to the API .env> is required');
  process.exit(1);
}

let api = readEnv(apiPath);
const changed = [];
const ensure = (key, make) => {
  if (rotate || !currentValue(api, key)) {
    api = setValue(api, key, make());
    changed.push(key);
  }
};
ensure('OAUTH_JWKS', newJwks);
ensure('OAUTH_COOKIE_KEYS', () => randomBytes(32).toString('base64url'));
ensure('OAUTH_MCP_CLIENT_SECRET', () => randomBytes(32).toString('base64url'));
writeFileSync(apiPath, api.endsWith('\n') ? api : `${api}\n`);

if (mcpPath) {
  const secret = currentValue(api, 'OAUTH_MCP_CLIENT_SECRET');
  const mcp = setValue(readEnv(mcpPath), 'MCP_CLIENT_SECRET', secret);
  writeFileSync(mcpPath, mcp.endsWith('\n') ? mcp : `${mcp}\n`);
  changed.push(`MCP_CLIENT_SECRET (${mcpPath})`);
}

console.log(
  changed.length > 0
    ? `Written (values not shown): ${changed.join(', ')}`
    : 'Nothing to do: every value is already set (use --rotate to replace them).',
);
