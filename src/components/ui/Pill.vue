<script setup lang="ts">
/**
 * Pill — DaisyUI `badge` with semantic colour and an optional status dot.
 */
import type { Tone } from "../../types/model";

interface Props {
  tone?: Tone;
  label?: string;
  /** Show a leading indicator dot. */
  dot?: boolean;
  /** Pulse the dot, for a live value. */
  pulse?: boolean;
  mono?: boolean;
  class?: string;
}

const props = withDefaults(defineProps<Props>(), {
  tone: "idle",
  label: undefined,
  dot: false,
  pulse: false,
  mono: false,
  class: "",
});
</script>

<template>
  <span
    class="badge badge-sm gap-1 border"
    :class="[
      props.tone === 'ok' ? 'badge-success' : '',
      props.tone === 'warn' ? 'badge-warning' : '',
      props.tone === 'crit' ? 'badge-error' : '',
      props.tone === 'info' ? 'badge-info' : '',
      props.tone === 'accent' ? 'badge-primary' : '',
      props.tone === 'idle' ? 'badge-ghost' : '',
      props.mono ? 'font-mono' : '',
      props.class,
    ]"
  >
    <span
      v-if="dot"
      class="size-1.5 rounded-full"
      :class="[
        props.tone === 'ok' ? 'bg-success' : '',
        props.tone === 'warn' ? 'bg-warning' : '',
        props.tone === 'crit' ? 'bg-error' : '',
        props.tone === 'info' ? 'bg-info' : '',
        props.tone === 'accent' ? 'bg-primary' : '',
        props.tone === 'idle' ? 'bg-base-content/40' : '',
        props.pulse ? 'animate-pulse' : '',
      ]"
    />
    <slot>{{ label }}</slot>
  </span>
</template>
