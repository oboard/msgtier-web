<script setup lang="ts">
/**
 * Sparkline — inline SVG trend with no external dependency.
 *
 * Deliberately hand-rolled rather than D3: these render inside table cells at
 * ~60x16px, where a D3 selection per row would cost far more than the path
 * arithmetic it saves.
 */
import { computed } from "vue";
import type { Sample, Tone } from "../../types/model";
import { toneVar } from "../../lib/format";

interface Props {
  data: Sample[] | number[];
  tone?: Tone;
  width?: number;
  height?: number;
  /** Fill the area under the line. */
  area?: boolean;
  /** Normalise against a fixed ceiling instead of the data's own range. */
  max?: number;
}

const props = withDefaults(defineProps<Props>(), {
  tone: "accent",
  width: 72,
  height: 18,
  area: true,
  max: undefined,
});

/** Accept either `{t,v}` samples or bare numbers. */
const values = computed<number[]>(() => {
  const raw = props.data;
  if (!raw || raw.length === 0) return [];
  if (typeof raw[0] === "number") return raw as number[];
  return (raw as Sample[]).map((s) => s.v);
});

const points = computed(() => {
  const vals = values.value;
  if (vals.length === 0) return "";
  if (vals.length === 1) {
    const y = props.height / 2;
    return `0,${y} ${props.width},${y}`;
  }

  const ceiling = props.max ?? Math.max(...vals, Number.EPSILON);
  const floor = props.max !== undefined ? 0 : Math.min(...vals);
  const span = Math.max(ceiling - floor, Number.EPSILON);

  const stepX = props.width / (vals.length - 1);
  return vals
    .map((v, i) => {
      const norm = (v - floor) / span;
      // Inset by 1px top and bottom so the stroke is never clipped.
      const y = props.height - 1 - norm * (props.height - 2);
      return `${(i * stepX).toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
});

const areaPath = computed(() => {
  if (!props.area || !points.value) return "";
  return `M0,${props.height} L${points.value.replaceAll(" ", " L")} L${props.width},${props.height} Z`;
});

const stroke = computed(() => toneVar(props.tone));
const gradientId = computed(() => `spark-${props.tone}-${props.width}-${props.height}`);
</script>

<template>
  <svg
    :width="width"
    :height="height"
    :viewBox="`0 0 ${width} ${height}`"
    class="overflow-visible block"
    role="img"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" :stop-color="stroke" stop-opacity="0.28" />
        <stop offset="100%" :stop-color="stroke" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path v-if="areaPath" :d="areaPath" :fill="`url(#${gradientId})`" />
    <polyline
      v-if="points"
      :points="points"
      fill="none"
      :stroke="stroke"
      stroke-width="1.25"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <line
      v-else
      :x1="0"
      :y1="height / 2"
      :x2="width"
      :y2="height / 2"
      stroke="var(--color-base-300)"
      stroke-width="1"
      stroke-dasharray="2 3"
    />
  </svg>
</template>
