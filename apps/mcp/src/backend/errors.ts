/** An error a tool reports to the assistant: a stable code and a safe message. */
export class ToolFailure extends Error {
  constructor(
    readonly code:
      | 'TENANT_REQUIRED'
      | 'INVALID_INPUT'
      | 'NOT_FOUND'
      | 'FORBIDDEN'
      | 'CONNECTION_REVOKED'
      | 'RATE_LIMITED'
      | 'API_TIMEOUT'
      | 'API_UNAVAILABLE'
      | 'UNEXPECTED_RESPONSE',
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ToolFailure';
  }
}
