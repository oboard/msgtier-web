<script setup lang="ts">
/**
 * Meter — DaisyUI `progress` bar with semantic colour.
 */
import { computed } from "vue";
import type { Tone } from "../../types/model";

interface Props {
  value: number | null;
  tone?: Tone;
  showValue?: boolean;
  label?: string;
}

const props = withDefaults(defineProps<Props>(), {
  tone: "accent",
  showValue: false,
  label: undefined,
});

const clamped = computed(() => {
  if (props.value === null || !Number.isFinite(props.value)) return 0;
  return Math.max(0, Math.min(100, props.value));
});

const toneClass = computed(() => {
  switch (props.tone) {
    case "ok":
      return "progress-success";
    case "warn":
      return "progress-warning";
    case "crit":
      return "progress-error";
    case "info":
      return "progress-info";
    default:
      return "progress-primary";
  }
});
</script>

<template>
  <div class="flex items-center gap-2 min-w-0">
    <span v-if="label" class="text-[11px] text-base-content/40 shrink-0 w-16 truncate">
      {{ label }}
    </span>
    <progress class="progress h-1.5 flex-1 min-w-6" :class="toneClass" :value="clamped" max="100" />
    <span v-if="showValue" class="font-mono text-[11px] text-base-content/60 shrink-0 w-10">
      {{ clamped.toFixed(0) }}%
    </span>
  </div>
</template>
