/**
 * Keeps a booking code from a private link (/booking/lookup#code=…) while the user signs in.
 * The code must not travel through the sign-in URLs (it would end up in server logs), so the
 * route guard parks it in sessionStorage (this tab only) and the lookup page picks it up once.
 */
const KEY = 'skyroute:pending-lookup-code';
const CODE_IN_HASH = /code=([A-Za-z0-9_-]{43})/;

export function codeFromHash(hash: string): string | null {
  return CODE_IN_HASH.exec(hash)?.[1] ?? null;
}

export function stashLookupCode(code: string) {
  try {
    sessionStorage.setItem(KEY, code);
  } catch {
    /* storage unavailable: the user can paste the code instead */
  }
}

export function takeLookupCode(): string | null {
  try {
    const code = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return code && /^[A-Za-z0-9_-]{43}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}
