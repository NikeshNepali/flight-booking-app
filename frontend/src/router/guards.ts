import type { RouteLocationNormalized } from 'vue-router';
import { useAuth } from '@/composables/useAuth';

/** Pages with meta.requiresAuth send signed-out visitors to the sign-in page, then back. */
export async function requireSignIn(to: RouteLocationNormalized) {
  if (!to.meta.requiresAuth) return true;
  const auth = useAuth();
  await auth.ensureLoaded();
  if (auth.state.current) return true;
  return { name: 'login', query: { returnTo: to.fullPath } };
}
