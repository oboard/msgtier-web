<script setup lang="ts">
/**
 * PageHeader — consistent page title block with a live refresh control.
 *
 * Every page gets the same shape: title, one-line description, and actions on
 * the right. This is what makes the app read as one console rather than four
 * independently styled screens.
 */
import { ref } from "vue";
import { refreshNow, connectionStateRef } from "../../stores/status";

interface Props {
  title: string;
  description?: string;
}

withDefaults(defineProps<Props>(), { description: undefined });

const refreshing = ref(false);

async function manualRefresh(): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    await refreshNow();
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <header class="flex items-start justify-between gap-3 mb-4">
    <div class="min-w-0">
      <h1 class="text-[17px] font-semibold text-base-content leading-tight truncate">
        {{ title }}
      </h1>
      <p v-if="description" class="text-[11.5px] text-base-content/60 mt-0.5 leading-snug">
        {{ description }}
      </p>
    </div>

    <div class="flex items-center gap-1.5 shrink-0">
      <slot name="actions" />
      <button
        class="btn btn-sm btn-square"
        :disabled="refreshing"
        :title="`Refresh now (${connectionStateRef})`"
        @click="manualRefresh"
      >
        <svg
          class="w-3.5 h-3.5"
          :class="refreshing ? 'animate-spin' : ''"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        >
          <path d="M20 11a8 8 0 10-2.3 5.7" />
          <path d="M20 4v5h-5" />
        </svg>
      </button>
    </div>
  </header>
</template>
