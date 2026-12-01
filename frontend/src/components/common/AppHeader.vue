<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { LogIn, LogOut, Plane, Search, Ticket, UserRound } from 'lucide-vue-next';
import { useAuth } from '@/composables/useAuth';

const auth = useAuth();
const route = useRoute();
const router = useRouter();

const user = computed(() => auth.state.current?.user ?? null);
const displayName = computed(() => user.value?.name ?? user.value?.email ?? 'Account');
const loginTarget = computed(() => ({
  name: 'login',
  query: { returnTo: route.name === 'login' ? '/' : route.fullPath },
}));

async function signOut() {
  await auth.signOut();
  if (route.meta.requiresAuth) router.push('/');
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
    <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
      <RouterLink to="/" class="flex items-center gap-2 text-lg font-bold text-slate-900">
        <span class="grid size-8 place-items-center rounded-lg bg-primary-600 text-white">
          <Plane class="size-5 -rotate-45" aria-hidden="true" />
        </span>
        SkyRoute
      </RouterLink>
      <nav aria-label="Main" class="flex items-center gap-1 text-sm font-medium">
        <RouterLink
          to="/"
          class="btn-ghost"
          active-class="bg-primary-50"
          aria-label="Search flights"
        >
          <Search class="size-4" aria-hidden="true" /><span class="hidden sm:inline"
            >Search flights</span
          >
        </RouterLink>
        <RouterLink
          :to="{ name: 'lookup' }"
          class="btn-ghost"
          active-class="bg-primary-50"
          aria-label="Find my booking"
        >
          <Ticket class="size-4" aria-hidden="true" /><span class="hidden sm:inline"
            >Find my booking</span
          >
        </RouterLink>

        <template v-if="user">
          <RouterLink
            :to="{ name: 'my-bookings' }"
            class="btn-ghost"
            active-class="bg-primary-50"
            aria-label="My bookings"
          >
            <img
              v-if="user.avatarUrl"
              :src="user.avatarUrl"
              alt=""
              class="size-6 rounded-full border border-slate-200"
              referrerpolicy="no-referrer"
            />
            <UserRound v-else class="size-4" aria-hidden="true" />
            <span class="hidden max-w-32 truncate md:inline">{{ displayName }}</span>
          </RouterLink>
          <button type="button" class="btn-ghost" aria-label="Sign out" @click="signOut">
            <LogOut class="size-4" aria-hidden="true" /><span class="hidden lg:inline"
              >Sign out</span
            >
          </button>
        </template>
        <RouterLink
          v-else-if="auth.state.loaded"
          :to="loginTarget"
          class="btn-ghost"
          aria-label="Sign in"
        >
          <LogIn class="size-4" aria-hidden="true" /><span class="hidden sm:inline">Sign in</span>
        </RouterLink>
      </nav>
    </div>
  </header>
</template>
