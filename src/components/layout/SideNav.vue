<script setup lang="ts">
/**
 * SideNav — the primary navigation.
 *
 * A fixed rail on desktop, a bottom bar on mobile. Each entry is a data
 * *domain* (overview / topology / connections / chat / node), replacing the
 * previous split where Network and Connections both showed route data and the
 * config card bg-base-100 border border-base-300 had no home at all.
 */
import { computed } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { remotePeers, connections, statusRef } from "../../stores/status";
import { isDark, toggleTheme, followsSystem, themeLabel } from "../../stores/theme";
import { currentLocale, setLocale, t, LOCALES, type Locale } from "../../lib/i18n";

const route = useRoute();

interface NavItem {
  name: string;
  label: string;
  to: string;
  icon: string;
  badge?: () => number | null;
}

interface NavEntry {
  name: string;
  key: "nav.overview" | "nav.topology" | "nav.connections" | "nav.chat" | "nav.node";
  to: string;
  icon: string;
  badge?: () => number | null;
}

const entries: NavEntry[] = [
  { name: "overview", key: "nav.overview", to: "/", icon: "grid" },
  { name: "topology", key: "nav.topology", to: "/topology", icon: "graph" },
  {
    name: "connections",
    key: "nav.connections",
    to: "/connections",
    icon: "link",
    badge: () => connections.value.length || null,
  },
  { name: "chat", key: "nav.chat", to: "/chat", icon: "chat" },
  {
    name: "node",
    key: "nav.node",
    to: "/node",
    icon: "server",
    badge: () => remotePeers.value.length || null,
  },
];

/** Labels are reactive so a language switch re-renders without a reload. */
const items = computed(() => entries.map((entry) => ({ ...entry, label: t(entry.key) })));

const activeName = computed(() => {
  const name = route.name;
  return typeof name === "string" ? name : "";
});

const hasPeers = computed(() => (statusRef.value?.peers.length ?? 0) > 0);
</script>

<template>
  <!-- Desktop rail -->
  <aside
    class="hidden md:flex flex-col w-52 shrink-0 bg-base-100 border-r border-base-300 h-screen sticky top-0"
  >
    <!-- identity -->
    <div class="px-4 py-4 shrink-0">
      <div class="flex items-center gap-2.5">
        <div
          class="w-7 h-7 rounded-md bg-primary/15 border border-primary/40 flex items-center justify-center shrink-0"
        >
          <span class="text-[11px] font-bold text-primary">MT</span>
        </div>
        <div class="min-w-0">
          <p class="text-[13px] font-semibold text-base-content leading-tight">MsgTier</p>
          <p class="text-[10px] text-base-content/40 leading-tight truncate">
            {{ t("nav.appSubtitle") }}
          </p>
        </div>
      </div>
    </div>

    <nav class="flex-1 px-2 py-1 overflow-y-auto">
      <p
        class="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-base-content/40"
      >
        Monitor
      </p>
      <ul class="space-y-0.5">
        <li v-for="item in items" :key="item.name">
          <RouterLink
            :to="item.to"
            class="flex items-center gap-2.5 px-2 py-1.5 rounded-field text-[13px] transition-colors group"
            :class="
              activeName === item.name
                ? 'bg-primary/15 text-primary'
                : 'text-base-content/80 hover:bg-base-300 hover:text-base-content'
            "
          >
            <svg
              class="w-4 h-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <template v-if="item.icon === 'grid'">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </template>
              <template v-else-if="item.icon === 'graph'">
                <circle cx="12" cy="5" r="2.5" />
                <circle cx="5" cy="18" r="2.5" />
                <circle cx="19" cy="18" r="2.5" />
                <path d="M12 7.5v3M10.5 12L7 15.5M13.5 12L17 15.5" />
              </template>
              <template v-else-if="item.icon === 'link'">
                <path d="M9 12h6" />
                <path d="M10.5 8.5H8a3.5 3.5 0 000 7h2.5" />
                <path d="M13.5 8.5H16a3.5 3.5 0 010 7h-2.5" />
              </template>
              <template v-else-if="item.icon === 'chat'">
                <path d="M20 12a7.5 7.5 0 01-10.6 6.8L4 20l1.2-5.4A7.5 7.5 0 1120 12z" />
              </template>
              <template v-else>
                <rect x="3" y="4" width="18" height="7" rx="1.5" />
                <rect x="3" y="13" width="18" height="7" rx="1.5" />
                <path d="M7 7.5h.01M7 16.5h.01" />
              </template>
            </svg>

            <span class="truncate">{{ item.label }}</span>

            <span
              v-if="item.badge && item.badge()"
              class="ml-auto font-mono tabular-nums text-xs text-right text-[10px] text-base-content/40"
            >
              {{ item.badge() }}
            </span>
          </RouterLink>
        </li>
      </ul>
    </nav>

    <!--
      Footer controls: language and theme.
      Language sits here because it is a durable personal preference, same as the
      theme — both are settings, not navigation.
    -->
    <div class="px-2 py-2 border-t border-base-300 shrink-0 space-y-1">
      <!-- language -->
      <div class="flex items-center gap-2 px-2 py-1">
        <svg
          class="w-4 h-4 shrink-0 text-base-content/60"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a15 15 0 010 18M12 3a15 15 0 000 18" />
        </svg>
        <div class="join flex-1" role="group" :aria-label="t('common.language')">
          <button
            v-for="option in LOCALES"
            :key="option.value"
            class="btn btn-xs join-item flex-1"
            :class="currentLocale === option.value ? 'btn-primary' : 'btn-ghost'"
            :aria-pressed="currentLocale === option.value"
            @click="setLocale(option.value as Locale)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <!-- theme -->
      <button
        class="w-full flex items-center gap-2 px-2 py-1.5 rounded-field text-[12px] text-base-content/80 hover:bg-base-300 hover:text-base-content transition-colors"
        :title="followsSystem ? t('common.followSystem') : t('common.theme')"
        @click="toggleTheme"
      >
        <svg
          v-if="isDark"
          class="w-4 h-4 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
        </svg>
        <svg
          v-else
          class="w-4 h-4 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path
            d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"
          />
        </svg>
        <span class="truncate">{{ themeLabel }}</span>
        <span v-if="followsSystem" class="badge badge-xs badge-ghost ml-auto shrink-0"> auto </span>
      </button>
    </div>
  </aside>

  <!-- Mobile bottom bar -->
  <nav
    class="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-base-100 border-t border-base-300 flex items-stretch"
  >
    <RouterLink
      v-for="item in items"
      :key="`m-${item.name}`"
      :to="item.to"
      class="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-12 transition-colors"
      :class="activeName === item.name ? 'text-primary' : 'text-base-content/60'"
    >
      <svg
        class="w-4.5 h-4.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <template v-if="item.icon === 'grid'">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </template>
        <template v-else-if="item.icon === 'graph'">
          <circle cx="12" cy="5" r="2.5" />
          <circle cx="5" cy="18" r="2.5" />
          <circle cx="19" cy="18" r="2.5" />
          <path d="M12 7.5v3M10.5 12L7 15.5M13.5 12L17 15.5" />
        </template>
        <template v-else-if="item.icon === 'link'">
          <path d="M9 12h6" />
          <path d="M10.5 8.5H8a3.5 3.5 0 000 7h2.5" />
          <path d="M13.5 8.5H16a3.5 3.5 0 010 7h-2.5" />
        </template>
        <template v-else-if="item.icon === 'chat'">
          <path d="M20 12a7.5 7.5 0 01-10.6 6.8L4 20l1.2-5.4A7.5 7.5 0 1120 12z" />
        </template>
        <template v-else>
          <rect x="3" y="4" width="18" height="7" rx="1.5" />
          <rect x="3" y="13" width="18" height="7" rx="1.5" />
        </template>
      </svg>
      <span class="text-[9px] font-medium">{{ item.label }}</span>
    </RouterLink>
  </nav>
</template>
