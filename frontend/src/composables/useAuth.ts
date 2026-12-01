import { reactive, readonly } from 'vue';
import { getCurrentUser, loginUrl, signOut as apiSignOut } from '@/services/auth';
import type { CurrentUser } from '@/types';

interface AuthState {
  current: CurrentUser | null;
  loaded: boolean;
}

const state = reactive<AuthState>({ current: null, loaded: false });
let loading: Promise<void> | null = null;

async function refresh(): Promise<void> {
  try {
    state.current = await getCurrentUser();
  } catch {
    state.current = null; // API unreachable: treat as signed out; pages show their own errors
  } finally {
    state.loaded = true;
  }
}

/**
 * Who is signed in. The session lives in an HttpOnly cookie the browser sends automatically;
 * JavaScript never sees it, so the app asks the API (/auth/me) instead.
 */
export function useAuth() {
  return {
    state: readonly(state),

    /** Loads the current user once; later calls reuse the same request. */
    ensureLoaded(): Promise<void> {
      loading ??= refresh();
      return loading;
    },

    refresh(): Promise<void> {
      loading = refresh();
      return loading;
    },

    /** Leaves the app for the provider's sign-in page; comes back to `returnTo` afterwards. */
    signIn(provider: string, returnTo: string) {
      window.location.assign(loginUrl(provider, returnTo));
    },

    async signOut(): Promise<void> {
      try {
        await apiSignOut();
      } finally {
        state.current = null;
        state.loaded = true;
      }
    },
  };
}
