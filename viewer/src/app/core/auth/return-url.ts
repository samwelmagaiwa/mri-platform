/**
 * Where to send a user after signing in. The value arrives in a query parameter, so it is untrusted: only a path
 * inside this app is accepted. Anything that could leave the site (another origin, a "//host" or "/\\host"
 * network-path reference, a scheme, control characters) is refused, which stops the sign-in page from being used
 * as an open redirect.
 */
export function safeReturnUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  // No scheme may hide before the first "/": the checks above already force a leading "/", this is the backstop.
  try {
    const parsed = new URL(value, 'http://app.invalid');
    if (parsed.origin !== 'http://app.invalid') return null;
  } catch {
    return null;
  }
  // Never bounce back to the sign-in page itself.
  return value.startsWith('/login') ? null : value;
}
