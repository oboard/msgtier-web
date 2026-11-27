/**
 * The application model — flat, typed, and safe to compute with.
 *
 * Every input input-bordered input-sm here is derived from the raw wire types by `normalize.ts`. The
 * rules that make this layer necessary:
 *
 *  - options arrive as `[]` / `[x]`, so `latency_ms` becomes `number | null`
 *    instead of the array that used to reach the UI (which string-concatenated
 *    into nonsense averages).
 *  - `UInt64` strings become numbers once, at the boundary.
 *  - `packet_loss_rate` stays a 0-100 percentage and is never re-scaled.
 */

export type Tone = "ok" | "warn" | "crit" | "info" | "idle" | "accent";

export type ConnectionState = "connected" | "connecting" | "offline";

/** A transport address, e.g. `udp://0.0.0.0:5668` or `ws://[::1]:5670`. */
export interface Endpoint {
  raw: string;
  protocol: string;
  host: string;
  port: number | null;
  isIpv6: boolean;
  /** True when the host is a wildcard bind (`0.0.0.0`, `::`, `*`). */
  isWildcard: boolean;
}

export interface NatPort {
  src: number;
  dst: number;
  protocol: string;
}

export interface Connection {
  id: string;
  peerId: string;
  relay: number;
  /** Latency in ms; null when the peer has not answered a ping yet. */
  latency: number | null;
  latencyHistory: number[];
  bandwidthMbps: number;
  /** 0-100 percentage, straight from the backend. */
  packetLossPct: number;
  quality: number;
  packetsSent: number;
  packetsLost: number;
  bytesSent: number;
  bytesReceived: number;
  lastSeen: number | null;
  lastPing: number | null;
  natType: string;
  ports: NatPort[];
  metadata: Record<string, string> | null;
}

export interface PeerScript {
  name: string;
  description: string;
  /** Remote nodes advertise scripts as a map of name -> shell command. */
  command: string | null;
}

export interface Channel {
  id: string;
  type: string;
  label: string;
  state: string;
  peerId: string;
  meta: Record<string, unknown> | null;
}

export interface PortForwardRuntime {
  id: string;
  protocol: string;
  peerId: string | null;
  listenHost: string | null;
  listenPort: number | null;
  state: string;
}

export interface ListeningPort {
  protocol: string;
  bindAddr: string;
  port: number;
  processName: string | null;
}

export interface Peer {
  id: string;
  /** Short stable label used in dense tables. */
  shortId: string;
  version: string;
  isSelf: boolean;
  home: string | null;
  addresses: Endpoint[];
  connections: Connection[];
  scripts: PeerScript[];
  channels: Channel[];
  portForwards: PortForwardRuntime[];
  localPorts: ListeningPort[];
  /** Aggregate health 0-100 derived from latency and loss. */
  health: number;
}

export interface Route {
  targetPeerId: string;
  nextHop: string;
  hops: number;
  timestamp: number | null;
}

export interface StunBinding {
  listener: string;
  server: string;
  mappedAddress: string;
  publicAddress: string;
  rttMs: number;
  supportsRfc5780: boolean;
  updatedAt: number | null;
}

export interface NodeStatus {
  peerId: string;
  status: string;
  listeners: Endpoint[];
  knownPeers: Endpoint[];
  peers: Peer[];
  peersCount: number;
  routes: Route[];
  stun: StunBinding[];
  /** The local node's own record, resolved from `peers` by id. */
  self: Peer | null;
  /** Every connection owned by the local node. */
  connections: Connection[];
  /** Wall-clock time this snapshot was decoded. */
  fetchedAt: number;
}

export interface PortMappingRule {
  id: string;
  peerId: string;
  remoteProtocol: string;
  remoteHost: string;
  remotePort: number;
  localHost: string;
  localPort: number;
  enabled: boolean;
  createdAt: number | null;
  note: string | null;
}

export type ChatKind = "text" | "file" | "image" | "video";

export interface ChatAttachment {
  id: string;
  filename: string;
  type: string;
  size: number | null;
}

export interface ChatMessage {
  id: string;
  sourceId: string;
  /** `broadcast` for the global channel, else a peer id or channel key. */
  targetId: string;
  kind: ChatKind;
  text: string;
  attachment: ChatAttachment | null;
  timestamp: number;
  isSelf: boolean;
  /** True while an outgoing message is not yet acknowledged. */
  pending?: boolean;
  failed?: boolean;
}

/** One point in a rolling time series. */
export interface Sample {
  t: number;
  v: number;
}
