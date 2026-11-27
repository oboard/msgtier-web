<script setup lang="ts">
/**
 * TimeSeriesChart — multi-series line chart for live metrics.
 *
 * Why not D3: the previous charts rebuilt their whole DOM subtree on every
 * poll (once a second), which is why the topology graph needed a manual
 * node-position cache just to stop the layout jumping. This renders from a
 * computed path string, so Vue's keyed patching does the minimum work and the
 * axis scales stay stable across updates.
 *
 * Colours come from CSS variables, so a theme switch needs no redraw logic.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { Sample } from "../../types/model";

export interface Series {
  key: string;
  label: string;
  color: string;
  data: Sample[];
}

interface Props {
  series: Series[];
  /** Chart body height in px. */
  height?: number;
  /** Fixed y ceiling; when omitted the data's own max is used. */
  max?: number;
  /** Format a y value for the axis and the legend. */
  format?: (v: number) => string;
  /** Fixed window in ms; when set, x is scaled to `now - window .. now`. */
  windowMs?: number;
  unit?: string;
}

const props = withDefaults(defineProps<Props>(), {
  height: 180,
  max: undefined,
  format: undefined,
  windowMs: undefined,
  unit: undefined,
});

const host = ref<HTMLDivElement | null>(null);
const width = ref(600);

let observer: ResizeObserver | null = null;

onMounted(() => {
  if (!host.value) return;
  observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      width.value = Math.max(240, entry.contentRect.width);
    }
  });
  observer.observe(host.value);
  width.value = Math.max(240, host.value.clientWidth);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

const PAD = { top: 8, right: 8, bottom: 18, left: 38 };

const plotW = computed(() => Math.max(10, width.value - PAD.left - PAD.right));
const plotH = computed(() => Math.max(10, props.height - PAD.top - PAD.bottom));

/** All timestamps across series, to build a shared x domain. */
const timeDomain = computed<[number, number]>(() => {
  if (props.windowMs !== undefined) {
    const now = Date.now();
    return [now - props.windowMs, now];
  }
  const times = props.series.flatMap((s) => s.data.map((d) => d.t));
  if (times.length === 0) {
    const now = Date.now();
    return [now - 60_000, now];
  }
  const min = Math.min(...times);
  const max = Math.max(...times);
  // Guard a zero-width domain, which would divide by zero below.
  return max > min ? [min, max] : [min - 1000, max];
});

const yCeiling = computed(() => {
  if (props.max !== undefined) return props.max;
  const values = props.series.flatMap((s) => s.data.map((d) => d.v));
  if (values.length === 0) return 1;
  const max = Math.max(...values);
  if (max <= 0) return 1;
  // Round up to a "nice" ceiling so the axis does not jitter every sample.
  const magnitude = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / magnitude) * magnitude;
});

function scaleX(t: number): number {
  const [min, max] = timeDomain.value;
  const span = Math.max(max - min, 1);
  return PAD.left + ((t - min) / span) * plotW.value;
}

function scaleY(v: number): number {
  const ceiling = yCeiling.value || 1;
  const norm = Math.max(0, Math.min(1, v / ceiling));
  return PAD.top + (1 - norm) * plotH.value;
}

/** Build a polyline path for one series. */
function linePath(data: Sample[]): string {
  if (data.length === 0) return "";
  if (data.length === 1) {
    const x = scaleX(data[0].t);
    const y = scaleY(data[0].v);
    return `M${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return data
    .map((d, i) => `${i === 0 ? "M" : "L"}${scaleX(d.t).toFixed(1)},${scaleY(d.v).toFixed(1)}`)
    .join(" ");
}

function areaPath(data: Sample[]): string {
  if (data.length < 2) return "";
  const base = PAD.top + plotH.value;
  const first = data[0];
  const last = data[data.length - 1];
  return `${linePath(data)} L${scaleX(last.t).toFixed(1)},${base} L${scaleX(first.t).toFixed(1)},${base} Z`;
}

/** Three horizontal gridlines, labelled. */
const yTicks = computed(() => {
  const ceiling = yCeiling.value || 1;
  return [0, 0.5, 1].map((f) => {
    const v = ceiling * f;
    return {
      v,
      y: scaleY(v),
      label: props.format ? props.format(v) : v.toFixed(v < 10 ? 1 : 0),
    };
  });
});

/** Relative time labels along the bottom. */
const xTicks = computed(() => {
  const [min, max] = timeDomain.value;
  const count = width.value < 420 ? 2 : 4;
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = min + ((max - min) * i) / count;
    const secondsAgo = Math.round((max - t) / 1000);
    return {
      x: scaleX(t),
      label: secondsAgo === 0 ? "now" : `-${secondsAgo}s`,
    };
  });
});

const hasData = computed(() => props.series.some((s) => s.data.length > 0));
const gradientPrefix = `ts-${Math.random().toString(36).slice(2, 8)}`;
</script>

<template>
  <div ref="host" class="w-full">
    <svg
      :width="width"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      class="block"
      role="img"
    >
      <defs>
        <linearGradient
          v-for="(s, i) in series"
          :id="`${gradientPrefix}-${i}`"
          :key="s.key"
          x1="0"
          y1="0"
          x2="0"
          y2="1"
        >
          <stop offset="0%" :stop-color="s.color" stop-opacity="0.22" />
          <stop offset="100%" :stop-color="s.color" stop-opacity="0" />
        </linearGradient>
      </defs>

      <!-- grid -->
      <g>
        <line
          v-for="tick in yTicks"
          :key="`gy-${tick.v}`"
          :x1="PAD.left"
          :y1="tick.y"
          :x2="PAD.left + plotW"
          :y2="tick.y"
          stroke="var(--color-base-300)"
          stroke-width="1"
          stroke-dasharray="2 3"
        />
        <text
          v-for="tick in yTicks"
          :key="`ly-${tick.v}`"
          :x="PAD.left - 6"
          :y="tick.y + 3"
          text-anchor="end"
          class="fill-base-content/40"
          style="font-size: 9px; font-family: var(--font-mono)"
        >
          {{ tick.label }}
        </text>
      </g>

      <!-- x labels -->
      <g>
        <text
          v-for="tick in xTicks"
          :key="`lx-${tick.x}`"
          :x="tick.x"
          :y="height - 5"
          text-anchor="middle"
          class="fill-base-content/40"
          style="font-size: 9px; font-family: var(--font-mono)"
        >
          {{ tick.label }}
        </text>
      </g>

      <!-- series -->
      <g v-if="hasData">
        <template v-for="(s, i) in series" :key="s.key">
          <path :d="areaPath(s.data)" :fill="`url(#${gradientPrefix}-${i})`" />
          <path
            :d="linePath(s.data)"
            fill="none"
            :stroke="s.color"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <!-- Leading dot marks the freshest sample. -->
          <circle
            v-if="s.data.length > 0"
            :cx="scaleX(s.data[s.data.length - 1].t)"
            :cy="scaleY(s.data[s.data.length - 1].v)"
            r="2.5"
            :fill="s.color"
          />
        </template>
      </g>

      <text
        v-else
        :x="PAD.left + plotW / 2"
        :y="PAD.top + plotH / 2"
        text-anchor="middle"
        class="fill-base-content/40"
        style="font-size: 11px"
      >
        collecting samples…
      </text>
    </svg>
  </div>
</template>
