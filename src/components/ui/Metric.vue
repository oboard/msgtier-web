<script setup lang="ts">
/**
 * Metric — a single KPI readout built from Tailwind utilities on a DaisyUI card.
 */
import { computed } from "vue";
import type { Sample, Tone } from "../../types/model";
import Sparkline from "./Sparkline.vue";

interface Props {
  label: string;
  value: string;
  unit?: string;
  tone?: Tone;
  hint?: string;
  history?: Sample[];
  delta?: string;
  deltaTone?: Tone;
}

const props = withDefaults(defineProps<Props>(), {
  unit: undefined,
  tone: "accent",
  hint: undefined,
  history: undefined,
  delta: undefined,
  deltaTone: "idle",
});

const valueClass = computed(() => {
  switch (props.tone) {
    case "ok":
      return "text-success";
    case "warn":
      return "text-warning";
    case "crit":
      return "text-error";
    case "info":
      return "text-info";
    case "idle":
      return "text-base-content/60";
    default:
      return "text-primary";
  }
});

const deltaClass = computed(() => {
  switch (props.deltaTone) {
    case "ok":
      return "badge-success";
    case "warn":
      return "badge-warning";
    case "crit":
      return "badge-error";
    case "info":
      return "badge-info";
    default:
      return "badge-ghost";
  }
});
</script>

<template>
  <div class="card card-border bg-base-100 px-3.5 py-3 flex flex-col gap-1 min-w-0">
    <div class="flex items-start justify-between gap-2">
      <span
        class="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 truncate"
      >
        {{ label }}
      </span>
      <span v-if="delta" class="badge badge-sm shrink-0" :class="deltaClass">
        {{ delta }}
      </span>
    </div>

    <div class="flex items-baseline gap-1 min-w-0">
      <span
        class="text-[22px] leading-none font-semibold tabular-nums truncate"
        :class="valueClass"
      >
        {{ value }}
      </span>
      <span v-if="unit" class="text-[11px] text-base-content/40 shrink-0">{{ unit }}</span>
    </div>

    <div class="flex items-end justify-between gap-2 mt-0.5 min-h-4">
      <span v-if="hint" class="text-[10px] text-base-content/40 truncate">{{ hint }}</span>
      <Sparkline
        v-if="history && history.length > 1"
        :data="history"
        :tone="tone"
        :width="56"
        :height="16"
        class="shrink-0"
      />
    </div>
  </div>
</template>
