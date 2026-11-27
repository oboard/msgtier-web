/**
 * Presentation formatters.
 *
 * All unit knowledge lives here so no component can invent its own scale. In
 * particular `packet_loss_rate` is a 0-100 integer from the backend and is
 * formatted as such — the previous UI multiplied it by 100 a second time.
 */

import type { Tone } from "../types/model";
import { currentLocale, t } from "./i18n";

/** `1234` -> `1.23k`, `1234567` -> `1.23M`. */
export function compactNumber(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return "–";
  const abs = Math.abs(n);
  if (abs < 1000) return String(Math.round(n));
  if (abs < 1_000_000) return `${(n / 1000).toFixed(digits)}k`;
  if (abs < 1_000_000_000) return `${(n / 1_000_000).toFixed(digits)}M`;
  return `${(n / 1_000_000_000).toFixed(digits)}B`;
}

/** Byte count -> human readable, base 1000 to match network conventions. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "–";
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let i = 0;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[i]}`;
}

/** Throughput in Mbps, switching to Kbps below 1. */
export function formatBandwidth(mbps: number | null | undefined): string {
  if (mbps === null || mbps === undefined || !Number.isFinite(mbps)) return "–";
  if (mbps < 0.001) return "0 Mbps";
  if (mbps < 1) return `${(mbps * 1000).toFixed(0)} Kbps`;
  if (mbps < 100) return `${mbps.toFixed(2)} Mbps`;
  if (mbps < 1000) return `${mbps.toFixed(1)} Mbps`;
  return `${(mbps / 1000).toFixed(2)} Gbps`;
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms < 1) return `<1 ms`;
  if (ms < 1000) return `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/**
 * `packet_loss_rate` is already a percentage (0-100). Do not rescale.
 */
export function formatPercent(pct: number | null | undefined, digits = 1): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "–";
  if (pct === 0) return "0%";
  if (pct < 0.01) return "<0.01%";
  return `${pct.toFixed(digits)}%`;
}

/** Latency tone thresholds for a P2P link. */
export function latencyTone(ms: number | null | undefined): Tone {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "idle";
  if (ms < 60) return "ok";
  if (ms < 200) return "info";
  if (ms < 500) return "warn";
  return "crit";
}

export function lossTone(pct: number | null | undefined): Tone {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "idle";
  if (pct === 0) return "ok";
  if (pct < 1) return "info";
  if (pct < 5) return "warn";
  return "crit";
}

export function healthTone(health: number): Tone {
  if (health >= 85) return "ok";
  if (health >= 65) return "info";
  if (health >= 40) return "warn";
  return "crit";
}

/** Relay depth: 1 is a direct link, higher means forwarded hops. */
export function relayTone(relay: number): Tone {
  if (relay <= 1) return "ok";
  if (relay <= 2) return "info";
  if (relay <= 4) return "warn";
  return "crit";
}

/** `1795593335341` -> `14:35:35`. */
export function formatClock(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "–";
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/** Absolute date + time, for tooltips on timestamps. */
export function formatDateTime(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "unknown";
  return new Date(ts).toLocaleString();
}

/**
 * Relative time, e.g. `12s ago` / `12 秒前`.
 *
 * The locale is read here rather than passed in so every caller stays simple;
 * this keeps the wording localized without threading a locale argument through
 * every component.
 */
export function formatRelative(ts: number | null | undefined, now = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return t("common.unknown");

  const zh = currentLocale.value === "zh";
  const delta = Math.max(0, now - ts);
  const s = Math.floor(delta / 1000);

  if (s < 5) return zh ? "刚刚" : "just now";
  if (s < 60) return zh ? `${s} 秒前` : `${s}s ago`;

  const m = Math.floor(s / 60);
  if (m < 60) return zh ? `${m} 分钟前` : `${m}m ago`;

  const h = Math.floor(m / 60);
  if (h < 24) return zh ? `${h} 小时前` : `${h}h ago`;

  const d = Math.floor(h / 24);
  return zh ? `${d} 天前` : `${d}d ago`;
}

/** Compact uptime-style duration from a millisecond delta. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** Shorten a peer id for dense columns while staying recognisable. */
export function shortenId(id: string, head = 8, tail = 4): string {
  if (!id) return "–";
  if (id.length <= head + tail + 1) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/**
 * DaisyUI text-colour class for a tone.
 *
 * A template literal like `text-${tone}` would produce `text-ok`, `text-warn`,
 * which are not Tailwind classes. Mapping explicitly keeps them real utilities
 * so Tailwind can see and emit them.
 */
export function toneTextClass(tone: Tone): string {
  switch (tone) {
    case "ok":
      return "text-success";
    case "warn":
      return "text-warning";
    case "crit":
      return "text-error";
    case "info":
      return "text-info";
    case "accent":
      return "text-primary";
    default:
      return "text-base-content/60";
  }
}

/** CSS variable reference for canvas/SVG fills that bypass Tailwind. */
export function toneVar(tone: Tone): string {
  switch (tone) {
    case "ok":
      return "var(--color-success)";
    case "warn":
      return "var(--color-warning)";
    case "crit":
      return "var(--color-error)";
    case "info":
      return "var(--color-info)";
    case "accent":
      return "var(--color-primary)";
    default:
      return "color-mix(in oklab, var(--color-base-content) 62%, transparent)";
  }
}
