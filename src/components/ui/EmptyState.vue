<script setup lang="ts">
/**
 * EmptyState — one consistent "nothing here" treatment.
 *
 * Console UIs are frequently empty (no peers yet, no scan run, backend
 * offline). A single muted block with an explanation beats the previous mix of
 * emoji heroes, alert boxes, and bare spans.
 */
interface Props {
  title: string;
  description?: string;
  compact?: boolean;
}

withDefaults(defineProps<Props>(), {
  description: undefined,
  compact: false,
});
</script>

<template>
  <div
    class="flex flex-col items-center justify-center text-center gap-1.5"
    :class="compact ? 'py-6 px-3' : 'py-12 px-6'"
  >
    <svg
      v-if="$slots.icon"
      class="w-7 h-7 text-base-content/40 mb-1"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
    >
      <slot name="icon" />
    </svg>
    <p class="text-[13px] font-medium text-base-content/80">{{ title }}</p>
    <p v-if="description" class="text-[11px] text-base-content/40 max-w-xs leading-relaxed">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-2">
      <slot />
    </div>
  </div>
</template>
