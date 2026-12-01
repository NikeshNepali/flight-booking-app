<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CircleAlert, Loader2, LockKeyhole, ShieldCheck } from 'lucide-vue-next';
import { useAuth } from '@/composables/useAuth';
import { ApiError } from '@/services/api';
import { getAuthProviders } from '@/services/auth';
import type { AuthProviders } from '@/types';

const route = useRoute();
const router = useRouter();
const auth = useAuth();

const providers = ref<AuthProviders | null>(null);
const loadError = ref<string | null>(null);
const redirecting = ref<string | null>(null);

/** Only same-site paths are accepted (the server enforces this too). */
const returnTo = computed(() => {
  const value = route.query.returnTo;
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : '/';
});

const errorMessages: Record<string, string> = {
  denied: 'Sign-in was cancelled. You can try again or choose another provider.',
  expired: 'The sign-in request expired or could not be verified. Please try again.',
  failed: 'We could not complete sign-in with the provider. Please try again.',
  unknown_provider: 'That sign-in option is not available.',
  not_configured: 'Sign-in is not configured on the server yet.',
};
const errorMessage = computed(() => {
  const code = route.query.error;
  return typeof code === 'string' ? (errorMessages[code] ?? errorMessages.failed) : null;
});

onMounted(async () => {
  await auth.ensureLoaded();
  if (auth.state.current) {
    router.replace(returnTo.value);
    return;
  }
  try {
    providers.value = await getAuthProviders();
  } catch (e) {
    loadError.value = e instanceof ApiError ? e.message : 'Could not load sign-in options.';
  }
});

function signIn(providerId: string) {
  redirecting.value = providerId;
  auth.signIn(providerId, returnTo.value);
}
</script>

<template>
  <div class="mx-auto max-w-md px-4 py-12">
    <div class="text-center">
      <span
        class="mx-auto grid size-12 place-items-center rounded-full bg-primary-50 text-primary-600"
      >
        <LockKeyhole class="size-6" aria-hidden="true" />
      </span>
      <h1 class="mt-4 text-2xl font-bold">Sign in to book</h1>
      <p class="mt-2 text-sm text-slate-600">
        Booking a flight needs an account so your bookings stay private and you can find them later.
        We never see your password.
      </p>
    </div>

    <div
      v-if="errorMessage"
      class="mt-6 flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
      role="alert"
    >
      <CircleAlert class="size-5 shrink-0" aria-hidden="true" />{{ errorMessage }}
    </div>

    <div class="card mt-6 p-5">
      <div v-if="!providers && !loadError" class="space-y-3" aria-busy="true">
        <div class="skeleton h-11 w-full rounded-xl" />
        <div class="skeleton h-11 w-full rounded-xl" />
      </div>

      <p v-else-if="loadError" class="text-sm text-red-700" role="alert">{{ loadError }}</p>

      <p
        v-else-if="providers && (!providers.enabled || providers.providers.length === 0)"
        class="text-sm text-slate-700"
      >
        Sign-in isn't available right now: no sign-in provider is configured on the server. If you
        run this app, see
        <code>docs/authentication.md</code>.
      </p>

      <div v-else-if="providers" class="space-y-3">
        <button
          v-for="provider in providers.providers"
          :key="provider.id"
          type="button"
          class="btn-secondary w-full py-3"
          :disabled="redirecting !== null"
          @click="signIn(provider.id)"
        >
          <Loader2
            v-if="redirecting === provider.id"
            class="size-4 animate-spin"
            aria-hidden="true"
          />
          Continue with {{ provider.name }}
        </button>
      </div>
    </div>

    <p class="mt-4 flex items-start gap-2 text-xs text-slate-500">
      <ShieldCheck class="size-4 shrink-0" aria-hidden="true" />
      We only receive your name, email and profile picture from the provider. Your session is kept
      in a secure, HttpOnly cookie.
    </p>
  </div>
</template>
