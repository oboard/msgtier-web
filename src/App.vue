<script setup lang="ts">
/**
 * App shell.
 *
 * Owns the two long-lived concerns: theme installation and status polling.
 * Everything else is a route. Polling starts here and nowhere else, which is
 * the structural fix for the previous design where components each ran their
 * own fetchers.
 */
import { onBeforeUnmount, onMounted } from "vue";
import { RouterView } from "vue-router";
import SideNav from "./components/layout/SideNav.vue";
import StatusBar from "./components/layout/StatusBar.vue";
import { installTheme } from "./stores/theme";
import { installLocale } from "./lib/i18n";
import { startStatusPolling, stopStatusPolling } from "./stores/status";

onMounted(() => {
  installTheme();
  installLocale();
  startStatusPolling();
});

onBeforeUnmount(() => {
  stopStatusPolling();
});
</script>

<template>
  <div class="flex bg-base text-base-content min-h-screen">
    <SideNav />

    <div class="flex-1 flex flex-col min-w-0 h-screen">
      <main class="flex-1 overflow-y-auto overflow-x-hidden">
        <!-- Bottom padding keeps content clear of the mobile nav bar. -->
        <div class="p-3 md:p-5 pb-20 md:pb-5">
          <RouterView v-slot="{ Component }">
            <component :is="Component" />
          </RouterView>
        </div>
      </main>

      <StatusBar />
    </div>
  </div>
</template>
