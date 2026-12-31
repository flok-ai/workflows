export function platformErrorCode(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!cause || typeof cause !== 'object' || !('code' in cause)) {
    return undefined;
  }
  const { code } = cause;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? code : undefined;
}

export function platformRequestFailure(operation: string, error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return operation + ' timed out';
  }
  const code = platformErrorCode(error);
  return operation + ' failed' + (code ? ': ' + code : '');
}
