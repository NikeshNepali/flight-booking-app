import type { RouteLocationNormalized } from 'vue-router';
import { useAuth } from '@/composables/useAuth';
import { codeFromHash, stashLookupCode } from '@/composables/usePendingLookupCode';

/** Pages with meta.requiresAuth send signed-out visitors to the sign-in page, then back. */
export async function requireSignIn(to: RouteLocationNormalized) {
  if (!to.meta.requiresAuth) return true;
  const auth = useAuth();
  await auth.ensureLoaded();
  if (auth.state.current) return true;

  // A private booking link's code stays in this tab instead of travelling through sign-in URLs.
  const code = codeFromHash(to.hash);
  if (code) stashLookupCode(code);
  const returnTo = code ? to.path : to.fullPath;
  return { name: 'login', query: { returnTo } };
}
