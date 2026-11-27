/**
 * Single source of truth for live node state.
 *
 * Replaces the previous design where every component fetched on its own timer
 * and a top-level `setInterval` replaced the whole payload every second (which
 * forced every D3 chart to re-render from scratch, once per second).
 *
 * Design:
 *  - one poller for `/api/status`; components never fetch it themselves
 *  - adaptive interval: fast while the tab is visible and something is live,
 *    slow when the link is failing, paused entirely when the tab is hidden
 *  - a fixed-length ring buffer of samples per peer, so charts read history
 *    from here instead of accumulating their own copies
 *  - backoff on consecutive failures, so a dead backend is not hammered
 */

import { computed, ref, shallowRef, watch } from "vue";
import type { Connection, NodeStatus, Peer, Sample } from "../types/model";
import { normalizeStatus } from "../lib/normalize";
import { setApiBase } from "../lib/api";
import type { RawStatus } from "../types/api";

/**
 * The API base path. This is the single place it is configured; the value is
 * pushed into the HTTP client so lib/ modules stay framework-free.
 */
export const apiBase = ref<string>("/api");

// Keep the client in sync, including when the base changes at runtime.
watch(apiBase, (value) => setApiBase(value), { immediate: true });

const status = shallowRef<NodeStatus | null>(null);
const connectionState = ref<"connected" | "connecting" | "offline">("connecting");
const lastError = ref<string | null>(null);
const lastSuccessAt = ref<number | null>(null);
const consecutiveFailures = ref(0);

/** Samples kept per series; 60 at 2s cadence is a 2 minute window. */
const HISTORY_SIZE = 60;

interface History {
  bandwidth: Sample[];
  latency: Sample[];
  loss: Sample[];
}

/** Per-peer rolling history, keyed by peer id. */
const peerHistory = shallowRef<Record<string, History>>({});
/** Aggregate history for the whole node. */
const nodeHistory = shallowRef<History>({ bandwidth: [], latency: [], loss: [] });

export const statusRef = status;
export const connectionStateRef = connectionState;
export const lastErrorRef = lastError;
export const lastSuccessAtRef = lastSuccessAt;
export const peerHistoryRef = peerHistory;
export const nodeHistoryRef = nodeHistory;

export const isLive = computed(() => connectionState.value === "connected");
export const selfPeer = computed<Peer | null>(() => status.value?.self ?? null);
export const connections = computed<Connection[]>(() => status.value?.connections ?? []);
export const peers = computed<Peer[]>(() => status.value?.peers ?? []);

/** Peers excluding the local node — what an operator thinks of as "the mesh". */
export const remotePeers = computed(() => peers.value.filter((p) => !p.isSelf));

export const totalBandwidth = computed(() =>
  connections.value.reduce((sum, c) => sum + c.bandwidthMbps, 0),
);

export const averageLatency = computed<number | null>(() => {
  const vals = connections.value
    .map((c) => c.latency)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
});

export const averageLoss = computed<number | null>(() => {
  if (connections.value.length === 0) return null;
  return connections.value.reduce((sum, c) => sum + c.packetLossPct, 0) / connections.value.length;
});

export const relayedCount = computed(() => connections.value.filter((c) => c.relay > 1).length);

export const directCount = computed(() => connections.value.filter((c) => c.relay <= 1).length);

/* --------------------------------------------------------------- history --- */

function pushSample(buffer: Sample[], t: number, v: number): Sample[] {
  const next =
    buffer.length >= HISTORY_SIZE ? buffer.slice(buffer.length - HISTORY_SIZE + 1) : buffer.slice();
  next.push({ t, v });
  return next;
}

function recordHistory(snapshot: NodeStatus): void {
  const t = snapshot.fetchedAt;

  // Aggregate series for the overview charts.
  const aggBandwidth = snapshot.connections.reduce((s, c) => s + c.bandwidthMbps, 0);
  const latencies = snapshot.connections
    .map((c) => c.latency)
    .filter((v): v is number => typeof v === "number");
  const aggLatency = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const aggLoss = snapshot.connections.length
    ? snapshot.connections.reduce((s, c) => s + c.packetLossPct, 0) / snapshot.connections.length
    : 0;

  const prev = nodeHistory.value;
  nodeHistory.value = {
    bandwidth: pushSample(prev.bandwidth, t, aggBandwidth),
    latency: pushSample(prev.latency, t, aggLatency),
    loss: pushSample(prev.loss, t, aggLoss),
  };

  // Per-peer series.
  const next: Record<string, History> = { ...peerHistory.value };
  for (const peer of snapshot.peers) {
    const conns = peer.connections;
    if (conns.length === 0) continue;

    const bandwidth = conns.reduce((s, c) => s + c.bandwidthMbps, 0);
    const peerLatencies = conns
      .map((c) => c.latency)
      .filter((v): v is number => typeof v === "number");
    const latency = peerLatencies.length
      ? peerLatencies.reduce((a, b) => a + b, 0) / peerLatencies.length
      : 0;
    const loss = conns.reduce((s, c) => s + c.packetLossPct, 0) / conns.length;

    const prevHistory = next[peer.id] ?? { bandwidth: [], latency: [], loss: [] };
    next[peer.id] = {
      bandwidth: pushSample(prevHistory.bandwidth, t, bandwidth),
      latency: pushSample(prevHistory.latency, t, latency),
      loss: pushSample(prevHistory.loss, t, loss),
    };
  }
  peerHistory.value = next;
}

/** Reset all history — used when the operator clears or the node changes. */
export function clearHistory(): void {
  peerHistory.value = {};
  nodeHistory.value = { bandwidth: [], latency: [], loss: [] };
}

/* ---------------------------------------------------------------- polling --- */

const VISIBLE_INTERVAL = 2000;
const HIDDEN_INTERVAL = 30000;
const FAILURE_INTERVAL = 5000;

let timer: number | null = null;
let inFlight = false;
let started = false;

async function fetchStatus(): Promise<void> {
  if (inFlight) return;
  inFlight = true;

  try {
    const response = await fetch(`${apiBase.value}/status`, {
      method: "GET",
      headers: { Accept: "application/json" },
      // Let the browser cache-serve nothing; this is a live endpoint.
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const raw = (await response.json()) as RawStatus;
    const snapshot = normalizeStatus(raw);

    status.value = snapshot;
    connectionState.value = "connected";
    lastError.value = null;
    lastSuccessAt.value = snapshot.fetchedAt;
    consecutiveFailures.value = 0;

    recordHistory(snapshot);
  } catch (error) {
    consecutiveFailures.value += 1;
    connectionState.value = "offline";
    lastError.value = error instanceof Error ? error.message : "Request failed";
  } finally {
    inFlight = false;
  }
}

function schedule(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  if (!started) return;

  const hidden = typeof document !== "undefined" && document.hidden;
  const interval = hidden
    ? HIDDEN_INTERVAL
    : consecutiveFailures.value > 0
      ? Math.min(FAILURE_INTERVAL * consecutiveFailures.value, 30000)
      : VISIBLE_INTERVAL;

  timer = window.setTimeout(async () => {
    await fetchStatus();
    schedule();
  }, interval);
}

function onVisibilityChange(): void {
  if (!started) return;
  if (!document.hidden) {
    // Returning to the tab: refresh immediately, then resume the cadence.
    void fetchStatus().then(schedule);
  } else {
    schedule();
  }
}

/** Start polling. Safe to call more than once. */
export function startStatusPolling(): void {
  if (started) return;
  started = true;
  document.addEventListener("visibilitychange", onVisibilityChange);
  void fetchStatus().then(schedule);
}

export function stopStatusPolling(): void {
  started = false;
  document.removeEventListener("visibilitychange", onVisibilityChange);
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
}

/** Force an immediate refresh (used by the manual refresh control). */
export async function refreshNow(): Promise<void> {
  await fetchStatus();
  schedule();
}
