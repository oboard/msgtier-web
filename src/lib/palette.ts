/**
 * Series palette, resolved from DaisyUI theme variables.
 *
 * There is no hard-coded colour list in the app. Each series index maps to a
 * DaisyUI semantic token, and the chart reads the *live* computed value, so
 * switching theme re-colours every chart with no redraw logic. Where more than
 * six series are needed the ramp wraps and is lightened/darkened with
 * `color-mix`, still relative to a theme token.
 */

import { cssVar } from "../stores/theme";

/** DaisyUI semantic tokens, in the order series take them. */
const SERIES_TOKENS = [
  "--color-primary",
  "--color-info",
  "--color-warning",
  "--color-accent",
  "--color-secondary",
  "--color-error",
  "--color-success",
];

/**
 * Fallback values, used only before mount or in a headless test where
 * `getComputedStyle` cannot resolve DaisyUI's variables.
 */
const FALLBACKS = ["#19c8b9", "#5b9cf5", "#e8b23a", "#a78bfa", "#7aa2f7", "#f87171", "#34d399"];

/** Stable colour for series index `i`. */
export function seriesColor(i: number): string {
  const index = i % SERIES_TOKENS.length;
  const resolved = cssVar(SERIES_TOKENS[index]);
  if (!resolved) return FALLBACKS[index];

  // Second and later laps through the ramp: shift lightness so two series with
  // the same token stay distinguishable.
  const lap = Math.floor(i / SERIES_TOKENS.length);
  if (lap === 0) return resolved;
  const amount = lap % 2 === 0 ? "28% white" : "22% black";
  return `color-mix(in oklab, ${resolved} 72%, ${amount})`;
}

export function gridColor(): string {
  return cssVar("--color-base-300") || "#252d3a";
}

export function axisColor(): string {
  return cssVar("--color-base-content") || "#7b8798";
}

/** Resolve any DaisyUI token to a usable colour, with a fallback. */
export function tokenColor(name: string, fallback = "#888888"): string {
  return cssVar(name) || fallback;
}
