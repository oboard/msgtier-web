/**
 * Wire -> model decoding.
 *
 * This module is the single place that knows about the backend's encoding
 * quirks. Keeping it pure (no Vue, no fetch) means it is cheap to unit test
 * and impossible for a component to accidentally re-implement.
 */

import type {
  RawChatMessage,
  RawConfig,
  RawConnection,
  RawHotConfig,
  RawPeer,
  RawPeerMetadata,
  RawPortMappingRule,
  RawRoute,
  RawStaticConfig,
  RawStatus,
  RawStunEntry,
  WireOption,
} from "../types/api";
import type {
  Channel,
  ChatAttachment,
  ChatKind,
  ChatMessage,
  Connection,
  Endpoint,
  ListeningPort,
  NatPort,
  Peer,
  PeerScript,
  PortForwardRuntime,
  PortMappingRule,
  Route,
  StunBinding,
  NodeStatus,
} from "../types/model";

/* ------------------------------------------------------------ primitives --- */

/**
 * Unwrap MoonBit's `Option` encoding: `None` arrives as `[]`, `Some x` as
 * `[x]`. Also tolerates a bare value in case the backend ever sends one.
 */
export function unwrapOption<T>(value: WireOption<T> | T | null | undefined): T | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.length > 0 ? (value[0] as T) : null;
  }
  return value as T;
}

/** Parse a `UInt64` decimal string into a number, or null. */
export function parseU64(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Read a metadata value that may be a JSON-encoded string, a real array, or
 * absent. The backend JSON-encodes structured metadata into `Map[String,String]`
 * values, so a `channels` entry can be `"[]"` (string) or `[]` (array).
 */
function asStructuredArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/* -------------------------------------------------------------- endpoints --- */

const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", "*", "[::]"]);

/**
 * Parse `proto://host:port`. A dedicated parser (rather than `new URL`) keeps
 * wildcard binds and bare IPv6 literals working, which `URL` rejects.
 */
export function normalizeEndpoint(raw: string): Endpoint {
  const fallback: Endpoint = {
    raw,
    protocol: "unknown",
    host: raw,
    port: null,
    isIpv6: false,
    isWildcard: false,
  };

  const schemeMatch = /^([a-z0-9+.-]+):\/\//i.exec(raw);
  if (!schemeMatch) return fallback;

  const protocol = schemeMatch[1].toLowerCase();
  const remainder = raw.slice(schemeMatch[0].length);

  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(remainder);
  if (bracketed) {
    const host = bracketed[1];
    return {
      raw,
      protocol,
      host,
      port: Number.parseInt(bracketed[2], 10),
      isIpv6: true,
      isWildcard: WILDCARD_HOSTS.has(host),
    };
  }

  const plain = /^([^:]+):(\d+)$/.exec(remainder);
  if (plain) {
    const host = plain[1];
    return {
      raw,
      protocol,
      host,
      port: Number.parseInt(plain[2], 10),
      isIpv6: false,
      isWildcard: WILDCARD_HOSTS.has(host),
    };
  }

  const bareIpv6 = remainder.includes(":");
  return {
    raw,
    protocol,
    host: remainder,
    port: null,
    isIpv6: bareIpv6,
    isWildcard: WILDCARD_HOSTS.has(remainder),
  };
}

/* ------------------------------------------------------------ connections --- */

function normalizeNatPort(raw: unknown): NatPort | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const src = typeof p.src === "number" ? p.src : Number(p.src);
  const dst = typeof p.dst === "number" ? p.dst : Number(p.dst);
  if (!Number.isFinite(src) || !Number.isFinite(dst)) return null;
  return {
    src,
    dst,
    protocol: typeof p.protocol === "string" ? p.protocol : "unknown",
  };
}

export function normalizeConnection(raw: RawConnection): Connection {
  // `latency_ms` is `Int?`, so it arrives as `[]` or `[166]`. Taking the last
  // history sample as a fallback keeps the column populated when the scalar is
  // absent but history exists.
  const latencyScalar = unwrapOption<number>(raw.latency_ms);
  const history = Array.isArray(raw.latency_history) ? raw.latency_history : [];
  const latency =
    typeof latencyScalar === "number" && Number.isFinite(latencyScalar)
      ? latencyScalar
      : history.length > 0
        ? history[history.length - 1]
        : null;

  const lossRaw = typeof raw.packet_loss_rate === "number" ? raw.packet_loss_rate : 0;
  // The backend already computes a 0-100 percentage. Values above 1 are
  // therefore percentages, not ratios; clamp to keep bad input visible but sane.
  const packetLossPct = Math.min(100, Math.max(0, lossRaw));

  return {
    id: raw.id ?? "",
    peerId: raw.peer_id ?? "",
    relay: typeof raw.relay === "number" ? raw.relay : 0,
    latency,
    latencyHistory: history.filter((v) => Number.isFinite(v)),
    bandwidthMbps:
      typeof raw.bandwidth_mbps === "number" && Number.isFinite(raw.bandwidth_mbps)
        ? raw.bandwidth_mbps
        : 0,
    packetLossPct,
    quality: typeof raw.quality === "number" ? raw.quality : 0,
    packetsSent: raw.packets_sent ?? 0,
    packetsLost: raw.packets_lost ?? 0,
    bytesSent: parseU64(raw.bytes_sent) ?? 0,
    bytesReceived: parseU64(raw.bytes_received) ?? 0,
    lastSeen: parseU64(raw.last_seen),
    lastPing: parseU64(unwrapOption<string>(raw.last_ping_time)),
    natType: raw.nat_type ?? "Unknown",
    ports: Array.isArray(raw.ports)
      ? raw.ports.map(normalizeNatPort).filter((p): p is NatPort => p !== null)
      : [],
    metadata: unwrapOption<Record<string, string>>(raw.metadata),
  };
}

/* ------------------------------------------------------------------ peers --- */

/**
 * Peer metadata can arrive as a plain object (via `/api/status`) or wrapped in
 * an Option array (the `PeerNode.metadata` input input-bordered input-sm is a `Map`, but defensively
 * accept both).
 */
function readPeerMetadata(raw: RawPeer): RawPeerMetadata {
  const value = raw.metadata;
  if (!value) return {};
  const unwrapped = unwrapOption<RawPeerMetadata>(value as WireOption<RawPeerMetadata>);
  if (unwrapped && typeof unwrapped === "object") return unwrapped;
  if (typeof value === "object" && !Array.isArray(value)) return value as RawPeerMetadata;
  return {};
}

/**
 * Scripts are advertised either as `string[]` or as a `name -> command` map
 * that has been JSON-encoded into a string. Both shapes are normalized so the
 * run card bg-base-100 border border-base-300 never has to care.
 */
export function normalizeScripts(value: unknown): PeerScript[] {
  if (!value) return [];

  const out: PeerScript[] = [];

  const pushFromArray = (arr: unknown[]) => {
    for (const item of arr) {
      if (typeof item === "string" && item.trim()) {
        out.push({ name: item.trim(), description: "", command: null });
      } else if (item && typeof item === "object") {
        for (const [name, command] of Object.entries(item as Record<string, unknown>)) {
          if (!name.trim()) continue;
          out.push({
            name,
            description: typeof command === "string" ? command : "",
            command: typeof command === "string" ? command : null,
          });
        }
      }
    }
  };

  if (Array.isArray(value)) {
    pushFromArray(value);
  } else if (typeof value === "object") {
    // A `name -> command` map: the config form uses this shape.
    for (const [name, command] of Object.entries(value as Record<string, unknown>)) {
      if (!name.trim()) continue;
      out.push({
        name,
        description: typeof command === "string" ? command : "",
        command: typeof command === "string" ? command : null,
      });
    }
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    // Try JSON first (map or array), then fall back to comma-separated names.
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) || (parsed && typeof parsed === "object")) {
        return normalizeScripts(parsed);
      }
    } catch {
      /* not JSON */
    }
    for (const name of trimmed.split(",")) {
      if (name.trim()) {
        out.push({ name: name.trim(), description: "", command: null });
      }
    }
  }

  // De-duplicate by name, preserving first occurrence.
  const seen = new Set<string>();
  return out.filter((s) => {
    if (seen.has(s.name)) return false;
    seen.add(s.name);
    return true;
  });
}

function normalizeChannels(value: unknown, peerId: string): Channel[] {
  const arr = asStructuredArray(value);
  if (!arr) return [];
  const out: Channel[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const id = typeof c.id === "string" ? c.id : "";
    if (!id) continue;
    out.push({
      id,
      type: typeof c.type === "string" ? c.type : "unknown",
      label: typeof c.label === "string" && c.label ? c.label : id,
      state: typeof c.state === "string" ? c.state : "unknown",
      peerId,
      meta: c.meta && typeof c.meta === "object" ? (c.meta as Record<string, unknown>) : null,
    });
  }
  return out;
}

function normalizePortForwards(value: unknown): PortForwardRuntime[] {
  const arr = asStructuredArray(value);
  if (!arr) return [];
  const out: PortForwardRuntime[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    out.push({
      id: typeof f.id === "string" ? f.id : "",
      protocol: typeof f.protocol === "string" ? f.protocol : "unknown",
      peerId: typeof f.peer_id === "string" ? f.peer_id : null,
      listenHost: typeof f.listen_host === "string" ? f.listen_host : null,
      listenPort: typeof f.listen_port === "number" ? f.listen_port : null,
      state: typeof f.state === "string" ? f.state : "unknown",
    });
  }
  return out.filter((f) => f.id !== "");
}

function normalizeLocalPorts(value: unknown): ListeningPort[] {
  const arr = asStructuredArray(value);
  if (!arr) return [];
  return arr
    .map((item) => normalizeListeningPort(item))
    .filter((p): p is ListeningPort => p !== null);
}

export function normalizeListeningPort(raw: unknown): ListeningPort | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const port = typeof p.port === "number" ? p.port : Number(p.port);
  if (!Number.isFinite(port)) return null;
  return {
    protocol: typeof p.protocol === "string" ? p.protocol : "unknown",
    bindAddr: typeof p.bind_addr === "string" ? p.bind_addr : "",
    port,
    processName: typeof p.process_name === "string" && p.process_name ? p.process_name : null,
  };
}

/**
 * Health score, 0-100.
 *
 * The backend's own `quality` input input-bordered input-sm is present but never populated (always 0),
 * so deriving it locally is the only way to get a meaningful number.
 *
 * Weighting reflects how an operator reads a link:
 *  - latency costs up to 45 points, saturating at 500 ms
 *  - packet loss costs up to 90 points, saturating at 10 %
 *
 * Loss is weighted far more heavily than latency: a 300 ms path still carries
 * traffic, whereas 10 % loss makes a link unusable for most protocols. Both
 * penalties are additive but capped, so a clean high-latency link still scores
 * well (55+) while a lossy one cannot.
 */
export function deriveHealth(connections: Connection[]): number {
  if (connections.length === 0) return 0;

  const latencies = connections
    .map((c) => c.latency)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const avgLatency = latencies.length
    ? latencies.reduce((a, b) => a + b, 0) / latencies.length
    : null;

  const avgLoss = connections.reduce((a, c) => a + c.packetLossPct, 0) / connections.length;

  let score = 100;
  if (avgLatency !== null) {
    // 0 ms -> 0 penalty; 500 ms and beyond -> the full 45 points.
    score -= Math.min(45, (avgLatency / 500) * 45);
  }
  // 10 % loss and beyond -> the full 90 points, which drives the score to ~10.
  score -= Math.min(90, avgLoss * 9);

  return Math.round(Math.max(0, Math.min(100, score)));
}

export function normalizePeer(raw: RawPeer, selfId: string): Peer {
  const metadata = readPeerMetadata(raw);
  const connections = Array.isArray(raw.connections)
    ? raw.connections.map(normalizeConnection)
    : [];

  return {
    id: raw.id,
    shortId: raw.id.length > 16 ? `${raw.id.slice(0, 16)}…` : raw.id,
    version: raw.version ?? "",
    isSelf: raw.id === selfId,
    home: typeof metadata.home === "string" && metadata.home ? metadata.home : null,
    addresses: Array.isArray(raw.addresses) ? raw.addresses.map(normalizeEndpoint) : [],
    connections,
    scripts: normalizeScripts(metadata.scripts),
    channels: normalizeChannels(metadata.channels, raw.id),
    portForwards: normalizePortForwards(metadata.port_forwards),
    localPorts: normalizeLocalPorts(metadata.local_ports),
    health: deriveHealth(connections),
  };
}

/* ----------------------------------------------------------------- routes --- */

export function normalizeRoute(raw: RawRoute): Route {
  return {
    targetPeerId: raw.target_peer_id ?? "",
    nextHop: raw.next_hop ?? "",
    hops: typeof raw.hops === "number" ? raw.hops : 0,
    timestamp: parseU64(raw.timestamp),
  };
}

export function normalizeStun(raw: RawStunEntry): StunBinding {
  return {
    listener: raw.listener ?? "",
    server: raw.server ?? "",
    mappedAddress: raw.mapped_address ?? "",
    publicAddress: raw.public_address ?? "",
    rttMs: typeof raw.rtt_ms === "number" ? raw.rtt_ms : 0,
    supportsRfc5780: raw.supports_rfc5780 === true,
    updatedAt: parseU64(raw.updated_at),
  };
}

/* ----------------------------------------------------------------- status --- */

export function normalizeStatus(raw: RawStatus): NodeStatus {
  const selfId = raw.peer_id ?? "";
  const peers = Array.isArray(raw.peers) ? raw.peers.map((p) => normalizePeer(p, selfId)) : [];

  const self = peers.find((p) => p.id === selfId) ?? null;
  const connections = self?.connections ?? [];

  return {
    peerId: selfId,
    status: raw.status ?? "unknown",
    listeners: Array.isArray(raw.listeners) ? raw.listeners.map(normalizeEndpoint) : [],
    knownPeers: Array.isArray(raw.known_peers) ? raw.known_peers.map(normalizeEndpoint) : [],
    peers,
    peersCount: typeof raw.peers_count === "number" ? raw.peers_count : peers.length,
    routes: Array.isArray(raw.routes) ? raw.routes.map(normalizeRoute) : [],
    stun: Array.isArray(raw.stun) ? raw.stun.map(normalizeStun) : [],
    self,
    connections,
    fetchedAt: Date.now(),
  };
}

/* ------------------------------------------------------------------ ports --- */

export function normalizePortMappingRule(raw: RawPortMappingRule): PortMappingRule {
  return {
    id: raw.id ?? "",
    peerId: raw.peer_id ?? "",
    remoteProtocol: raw.remote_protocol ?? "tcp",
    remoteHost: raw.remote_host ?? "",
    remotePort: typeof raw.remote_port === "number" ? raw.remote_port : 0,
    localHost: raw.local_host ?? "",
    localPort: typeof raw.local_port === "number" ? raw.local_port : 0,
    enabled: raw.enabled === true,
    createdAt: parseU64(raw.created_at),
    note: typeof raw.note === "string" && raw.note ? raw.note : null,
  };
}

/* ------------------------------------------------------------------ chats --- */

export function normalizeChatKind(raw: unknown): ChatKind {
  return raw === "file" || raw === "image" || raw === "video" ? raw : "text";
}

export function normalizeAttachment(content: unknown): ChatAttachment | null {
  if (!content || typeof content !== "object") return null;
  const c = content as Record<string, unknown>;
  const id = typeof c.id === "string" ? c.id : "";
  if (!id) return null;
  const size = typeof c.size === "number" ? c.size : null;
  return {
    id,
    filename: typeof c.filename === "string" && c.filename ? c.filename : "file",
    type: typeof c.type === "string" && c.type ? c.type : "application/octet-stream",
    size,
  };
}

export function normalizeChatMessage(raw: RawChatMessage, selfId: string): ChatMessage | null {
  if (!raw.id || !raw.source_id) return null;

  const kind = normalizeChatKind(raw.kind);
  const isAttachment = kind !== "text";

  const attachment = isAttachment ? normalizeAttachment(raw.content) : null;

  // Text payloads are strings on the wire. A non-string is unexpected, so it
  // is ignored rather than coerced — `String(obj)` would render "[object Object]".
  const text = !isAttachment && typeof raw.content === "string" ? raw.content : "";

  // A file/image/video message whose payload failed to decode is dropped
  // rather than rendered as an unusable bubble.
  if (isAttachment && !attachment) return null;

  const timestamp =
    typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp)
      ? raw.timestamp
      : typeof raw.timestamp === "string" && Number.isFinite(Number(raw.timestamp))
        ? Number(raw.timestamp)
        : Date.now();

  return {
    id: raw.id,
    sourceId: raw.source_id,
    targetId: raw.target_id || "broadcast",
    kind,
    text,
    attachment,
    timestamp,
    isSelf: raw.source_id === selfId,
  };
}

/* ----------------------------------------------------------------- config --- */

export interface NormalizedConfig {
  staticConfig: RawStaticConfig | null;
  hotConfig: RawHotConfig | null;
}

export function normalizeConfig(raw: RawConfig): NormalizedConfig {
  return {
    staticConfig: raw.static_config ?? null,
    hotConfig: raw.hot_config ?? null,
  };
}
