/**
 * Raw wire types — exactly what the MoonBit backend emits, no interpretation.
 *
 * These deliberately encode the backend's *actual* JSON, including its
 * surprising shapes, so the mismatch is visible in one place instead of being
 * papered over at every call site:
 *
 *  - `Int?` / `UInt64?` / `Map?` fields serialize as single-element arrays
 *    (`Some x` -> `[x]`, `None` -> `[]`), because MoonBit's derived `ToJson`
 *    encodes `Option` as a 0- or 1-length array.
 *  - `UInt64` serializes as a decimal *string* (no precision loss in JSON).
 *  - `packet_loss_rate` is a 0-100 integer percentage, not a 0-1 ratio.
 *
 * `normalize.ts` turns all of this into the flat model in `types/model.ts`.
 */

/** `Option<T>` on the wire: `[]` (none) or `[value]` (some). */
export type WireOption<T> = [] | [T];

/** A `UInt64` on the wire: decimal string. */
export type WireU64 = string;

export interface RawPortMapping {
  src: number;
  protocol: string;
  dst: number;
}

export interface RawConnection {
  id: string;
  peer_id: string;
  last_seen: WireU64;
  quality: number;
  relay: number;
  ports: RawPortMapping[];
  metadata: WireOption<Record<string, string>>;
  latency_ms: WireOption<number>;
  latency_history: number[];
  packets_sent: number;
  packets_lost: number;
  bytes_sent: WireU64;
  bytes_received: WireU64;
  last_ping_time: WireOption<WireU64>;
  bandwidth_mbps: number;
  packet_loss_rate: number;
  nat_type: string;
}

/**
 * Peer metadata is a `Map[String, String]` whose values are JSON-encoded
 * strings for structured keys. Depending on the producer a structured value
 * arrives either as a real array or as a string containing JSON, so every
 * structured input input-bordered input-sm must be read tolerantly.
 */
export interface RawPeerMetadata {
  home?: string;
  scripts?: string[] | string;
  channels?: unknown[] | string;
  port_forwards?: unknown[] | string;
  local_ports?: unknown[] | string;
  [key: string]: unknown;
}

export interface RawPeer {
  id: string;
  version: string;
  metadata: RawPeerMetadata | WireOption<RawPeerMetadata> | null;
  addresses: string[];
  connections: RawConnection[];
}

export interface RawRoute {
  target_peer_id: string;
  next_hop: string;
  hops: number;
  timestamp: WireU64;
}

export interface RawStunEntry {
  listener: string;
  server: string;
  mapped_address: string;
  public_address: string;
  rtt_ms: number;
  supports_rfc5780: boolean;
  updated_at: WireU64;
}

/** `GET /api/status` */
export interface RawStatus {
  peer_id: string;
  status: string;
  listeners: string[];
  known_peers: string[];
  peers: RawPeer[];
  peers_count: number;
  routes: RawRoute[];
  stun: RawStunEntry[];
}

/** `GET /api/port_scan/local` */
export interface RawLocalPort {
  protocol: string;
  bind_addr: string;
  port: number;
  process_name?: string | null;
}

export interface RawPortScanLocal {
  ports: RawLocalPort[];
}

export interface RawPortScanPeerEntry {
  last_updated: WireU64;
  ports: RawLocalPort[];
}

export interface RawPortScanPeers {
  peers: Record<string, RawPortScanPeerEntry>;
}

/** A user-created forward rule (persisted), distinct from runtime NAT ports. */
export interface RawPortMappingRule {
  id: string;
  peer_id: string;
  remote_protocol: string;
  remote_host: string;
  remote_port: number;
  local_host: string;
  local_port: number;
  enabled: boolean;
  created_at: WireU64;
  note?: string | null;
}

export interface RawPortMappings {
  mappings: RawPortMappingRule[];
}

/** `GET /api/chat/messages` */
export interface RawChatMessage {
  id?: string;
  source_id?: string;
  target_id?: string;
  kind: string;
  content?: unknown;
  timestamp?: number | string;
}

export interface RawChatHistory {
  items?: RawChatMessage[];
  has_more?: boolean;
  next_before?: number | null;
}

/** `GET /api/config` — static layer is fixed at boot, hot layer reloadable. */
export interface RawStaticConfig {
  id: string;
  secret: string;
  peers: string[];
  listeners: string[];
  web_api?: string[] | string | null;
}

export interface RawHotConfig {
  scripts?: Record<string, string> | unknown[] | null;
  metadata?: Record<string, string> | null;
  log?: string | null;
  relay_network_whitelist?: string[] | null;
  relay_all_peer_rpc?: boolean | null;
  foreign_relay_bps_limit?: number | null;
  upload_dir?: string | null;
  disable_encryption?: boolean | null;
  hot_reload?: { enable?: boolean | null; secret?: string | null } | null;
}

export interface RawConfig extends RawHotConfig {
  static_config?: RawStaticConfig;
  hot_config?: RawHotConfig;
}
