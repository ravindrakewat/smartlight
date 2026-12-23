/**
 * Who may register as an OAuth client, and where codes may be sent.
 *
 * Dynamic Client Registration is open (Claude and ChatGPT register themselves),
 * so the redirect URI is the control: only the assistants' published callback
 * URLs are accepted, plus loopback URLs outside production for local testing
 * (MCP Inspector). Matching is exact, as OAuth 2.1 requires.
 */
export const ASSISTANT_REDIRECT_URIS: readonly string[] = [
  // Claude (claude.ai today; claude.com announced as the future callback host).
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  // ChatGPT, for authorization servers that return `iss` (RFC 9207), as this one does.
  'https://chatgpt.com/connector_platform_oauth_redirect',
];

/** Client id of the MCP server's own confidential client (token exchange only). */
export const MCP_SERVER_CLIENT_ID = 'smart-light-mcp';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isAllowedRedirectUri(uri: string, isProduction: boolean): boolean {
  if (ASSISTANT_REDIRECT_URIS.includes(uri)) {
    return true;
  }
  if (isProduction) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && !url.hash;
}

/** Browser origins allowed to call discovery/registration/token (local tools only). */
export function isAllowedCorsOrigin(origin: string, isProduction: boolean): boolean {
  if (isProduction) {
    return false;
  }
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
