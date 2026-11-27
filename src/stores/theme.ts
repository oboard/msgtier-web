/**
 * Theme state — driven entirely by DaisyUI.
 *
 * Two themes only, `ops-dark` and `ops-light`, both declared in app.css. A
 * theme is just a `data-theme` value on `<html>`; DaisyUI emits one
 * `[data-theme="..."]` rule per theme, so switching is a single attribute write.
 *
 * First visit follows the OS `prefers-color-scheme`. Once the user picks a
 * theme explicitly that choice is remembered and the OS is ignored — a manual
 * choice must not be silently overridden by a later system change.
 */

import { computed, ref, watch } from "vue";

export type ThemeName = "ops-dark" | "ops-light";

/** `null` means "no explicit choice yet" — follow the OS. */
type StoredTheme = ThemeName | null;

interface ThemeOption {
  value: ThemeName;
  label: string;
  labelZh: string;
  dark: boolean;
}

export const THEMES: ThemeOption[] = [
  { value: "ops-dark", label: "Dark", labelZh: "暗色", dark: true },
  { value: "ops-light", label: "Light", labelZh: "亮色", dark: false },
];

const STORAGE_KEY = "msgtier.theme";
const THEME_VALUES = new Set<string>(THEMES.map((t) => t.value));

const systemPrefersDark = ref(mediaQueryDark());
const stored = ref<StoredTheme>(readStored());

function mediaQueryDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function readStored(): StoredTheme {
  if (typeof localStorage === "undefined") return null;
  const value = localStorage.getItem(STORAGE_KEY);
  return value && THEME_VALUES.has(value) ? (value as ThemeName) : null;
}

/** The theme actually applied right now. */
export const resolvedTheme = computed<ThemeName>(() => {
  if (stored.value) return stored.value;
  return systemPrefersDark.value ? "ops-dark" : "ops-light";
});

export const isDark = computed(() => resolvedTheme.value === "ops-dark");

/** True while the app is still following the OS preference. */
export const followsSystem = computed(() => stored.value === null);

export const themeLabel = computed(() => (isDark.value ? "Dark" : "Light"));

export const themeLabelZh = computed(() => (isDark.value ? "暗色" : "亮色"));

function apply(theme: ThemeName): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  // Keep browser chrome (address bar, native controls) consistent.
  document.documentElement.style.colorScheme = theme === "ops-dark" ? "dark" : "light";
}

/** Set an explicit theme and remember it. */
export function setTheme(next: ThemeName): void {
  stored.value = next;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(STORAGE_KEY, next);
  }
}

export function toggleTheme(): void {
  setTheme(isDark.value ? "ops-light" : "ops-dark");
}

/** Drop the explicit choice and follow the OS again. */
export function useSystemTheme(): void {
  stored.value = null;
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(STORAGE_KEY);
  }
}

/** Resolve a live DaisyUI CSS variable, for SVG/canvas draws. */
export function cssVar(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let installed = false;

/**
 * Install the theme: apply immediately, keep `<html>` in sync, and track the OS
 * preference so `system` mode stays correct when it changes.
 *
 * The initial theme is also written into `<html data-theme>` before Vue mounts
 * (see index.html) to avoid a flash of the wrong colour scheme.
 */
export function installTheme(): void {
  if (installed) return;
  installed = true;

  apply(resolvedTheme.value);
  watch(resolvedTheme, (theme) => apply(theme));

  if (typeof window !== "undefined" && window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      systemPrefersDark.value = event.matches;
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
    }
  }
}

/** Used by the pre-mount inline script in index.html. */
export { THEME_VALUES };
