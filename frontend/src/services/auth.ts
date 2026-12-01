import type { AuthProviders, CurrentUser } from '@/types';
import { ApiError, apiRequest, http } from './api';

export async function getAuthProviders(): Promise<AuthProviders> {
  const { data } = await apiRequest<AuthProviders>({ url: '/auth/providers' });
  return data;
}

/** The signed-in user, or null when there is no valid session. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  try {
    const { data } = await apiRequest<CurrentUser>({ url: '/auth/me' });
    return data;
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === 'AUTH_REQUIRED' || error.code === 'CONFIG_ERROR')
    )
      return null;
    throw error;
  }
}

export async function signOut(): Promise<void> {
  await apiRequest({ url: '/auth/logout', method: 'POST' });
}

/**
 * URL that starts OAuth sign-in. It's a full-page navigation (not an API call): the backend
 * redirects to the provider and back, then to `returnTo` inside the app.
 */
export function loginUrl(provider: string, returnTo: string): string {
  const base = (http.defaults.baseURL ?? '/api').replace(/\/$/, '');
  return `${base}/auth/login/${encodeURIComponent(provider)}?returnTo=${encodeURIComponent(returnTo)}`;
}
