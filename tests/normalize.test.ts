/**
 * Regression tests for the wire -> model decoding.
 *
 * Every case here corresponds to a real defect observed against a running
 * backend. They are written against literal payloads captured from
 * `GET /api/status` so they fail if the backend encoding changes.
 */

import { expect, test } from "vite-plus/test";

import {
  deriveHealth,
  normalizeChatMessage,
  normalizeConnection,
  normalizeEndpoint,
  normalizePeer,
  normalizeScripts,
  normalizeStatus,
  parseU64,
  unwrapOption,
} from "../src/lib/normalize.ts";
import { formatLatency, formatPercent, formatBandwidth, formatBytes } from "../src/lib/format.ts";

test("unwrapOption reads MoonBit's 0/1-length array encoding", () => {
  expect(unwrapOption([])).toBe(null);
  expect(unwrapOption([166])).toBe(166);
  expect(unwrapOption(["1795593332980"])).toBe("1795593332980");
  // A bare value is tolerated in case the backend stops wrapping.
  expect(unwrapOption(42)).toBe(42);
  expect(unwrapOption(null)).toBe(null);
});

test("latency_ms as a one-element array becomes a plain number", () => {
  const conn = normalizeConnection({
    id: "abc",
    peer_id: "peer-1",
    last_seen: "1795593335341",
    quality: 0,
    relay: 1,
    ports: [],
    metadata: [],
    // The backend encodes `Int?` as an array.
    latency_ms: [166],
    latency_history: [176, 154, 175, 141, 164],
    packets_sent: 10,
    packets_lost: 1,
    bytes_sent: "0",
    bytes_received: "31080",
    last_ping_time: ["1795593332980"],
    bandwidth_mbps: 0.0927,
    packet_loss_rate: 0,
    nat_type: "Unknown",
  });

  expect(conn.latency).toBe(166);
  expect(typeof conn.latency).toBe("number");
  expect(conn.lastPing).toBe(1795593332980);
  // bytes are UInt64 strings on the wire.
  expect(conn.bytesReceived).toBe(31080);
  expect(conn.bytesSent).toBe(0);
});

test("absent latency falls back to the newest history sample", () => {
  const conn = normalizeConnection({
    id: "abc",
    peer_id: "p",
    last_seen: "1",
    quality: 0,
    relay: 1,
    ports: [],
    metadata: [],
    latency_ms: [],
    latency_history: [10, 20, 30],
    packets_sent: 0,
    packets_lost: 0,
    bytes_sent: "0",
    bytes_received: "0",
    last_ping_time: [],
    bandwidth_mbps: 0,
    packet_loss_rate: 0,
    nat_type: "Unknown",
  });
  expect(conn.latency).toBe(30);
});

test("latency is null, never an array, when no sample exists", () => {
  const conn = normalizeConnection({
    id: "a",
    peer_id: "p",
    last_seen: "0",
    quality: 0,
    relay: 1,
    ports: [],
    metadata: [],
    latency_ms: [],
    latency_history: [],
    packets_sent: 0,
    packets_lost: 0,
    bytes_sent: "0",
    bytes_received: "0",
    last_ping_time: [],
    bandwidth_mbps: 0,
    packet_loss_rate: 0,
    nat_type: "Unknown",
  });
  expect(conn.latency).toBe(null);
  expect(formatLatency(conn.latency)).toBe("–");
});

test("packet_loss_rate stays a 0-100 percentage and is never re-scaled", () => {
  const make = (rate: number) =>
    normalizeConnection({
      id: "a",
      peer_id: "p",
      last_seen: "0",
      quality: 0,
      relay: 1,
      ports: [],
      metadata: [],
      latency_ms: [],
      latency_history: [],
      packets_sent: 100,
      packets_lost: rate,
      bytes_sent: "0",
      bytes_received: "0",
      last_ping_time: [],
      bandwidth_mbps: 0,
      packet_loss_rate: rate,
      nat_type: "Unknown",
    });

  expect(make(0).packetLossPct).toBe(0);
  expect(make(5).packetLossPct).toBe(5);
  expect(make(37).packetLossPct).toBe(37);

  // The old UI multiplied by 100 again, rendering 500% for a 5% loss.
  expect(formatPercent(make(5).packetLossPct)).toBe("5.0%");
  expect(formatPercent(make(37).packetLossPct)).toBe("37.0%");
  expect(formatPercent(make(0).packetLossPct)).toBe("0%");

  // Out-of-range input is clamped rather than displayed.
  expect(make(250).packetLossPct).toBe(100);
});

test("average latency computed from a 3-peer mesh is sane", () => {
  // This is the exact shape that produced 82089 ms through string coercion:
  // `(sum + [166])` concatenates instead of adding.
  const raw = [166, 194, 152];
  const conns = raw.map((value, i) =>
    normalizeConnection({
      id: `c${i}`,
      peer_id: `p${i}`,
      last_seen: "0",
      quality: 0,
      relay: 1,
      ports: [],
      metadata: [],
      latency_ms: [value],
      latency_history: [value],
      packets_sent: 0,
      packets_lost: 0,
      bytes_sent: "0",
      bytes_received: "0",
      last_ping_time: [],
      bandwidth_mbps: 0,
      packet_loss_rate: 0,
      nat_type: "Unknown",
    }),
  );

  const valid = conns.map((c) => c.latency).filter((v): v is number => typeof v === "number");
  const avg = valid.reduce((a, b) => a + b, 0) / valid.length;

  expect(valid.length).toBe(3);
  expect(avg).toBeCloseTo(170.67, 1);
  expect(formatLatency(avg)).toBe("171 ms");
});

test("connection metadata unwraps from its array envelope", () => {
  const conn = normalizeConnection({
    id: "a",
    peer_id: "p",
    last_seen: "0",
    quality: 0,
    relay: 1,
    ports: [],
    metadata: [{ home: "https://example.com" }],
    latency_ms: [],
    latency_history: [],
    packets_sent: 0,
    packets_lost: 0,
    bytes_sent: "0",
    bytes_received: "0",
    last_ping_time: [],
    bandwidth_mbps: 0,
    packet_loss_rate: 0,
    nat_type: "Unknown",
  });
  expect(conn.metadata).toEqual({ home: "https://example.com" });
});

test("endpoint parsing handles wildcards and bracketed IPv6", () => {
  const v4 = normalizeEndpoint("udp://0.0.0.0:5668");
  expect(v4.protocol).toBe("udp");
  expect(v4.host).toBe("0.0.0.0");
  expect(v4.port).toBe(5668);
  expect(v4.isWildcard).toBe(true);

  const v6 = normalizeEndpoint("tcp://[fd7a:115c:a1e0::1735:27d]:6667");
  expect(v6.isIpv6).toBe(true);
  expect(v6.port).toBe(6667);
  expect(v6.isWildcard).toBe(false);

  const quic = normalizeEndpoint("quic://100.90.150.37:10104");
  expect(quic.protocol).toBe("quic");
  expect(quic.port).toBe(10104);
});

test("scripts normalize from a name->command map, an array, and a string", () => {
  // The config layer advertises a map; peers gossip a plain array.
  const fromMap = normalizeScripts({ check_in: "./check_in.sh", bash: "bash" });
  expect(fromMap.map((s) => s.name).sort()).toEqual(["bash", "check_in"]);
  expect(fromMap.find((s) => s.name === "bash")?.command).toBe("bash");

  const fromArray = normalizeScripts(["chrome", "echo", "ls"]);
  expect(fromArray.map((s) => s.name)).toEqual(["chrome", "echo", "ls"]);
  expect(fromArray[0].command).toBe(null);

  // JSON-encoded into a metadata string value.
  const fromString = normalizeScripts('["fastfetch"]');
  expect(fromString.map((s) => s.name)).toEqual(["fastfetch"]);

  // Comma-separated legacy form.
  const fromCsv = normalizeScripts("a, b ,c");
  expect(fromCsv.map((s) => s.name)).toEqual(["a", "b", "c"]);

  expect(normalizeScripts(null)).toEqual([]);
  expect(normalizeScripts("")).toEqual([]);
});

test("duplicate script names are collapsed", () => {
  const scripts = normalizeScripts(["echo", "echo", "ls"]);
  expect(scripts.map((s) => s.name)).toEqual(["echo", "ls"]);
});

test("peer metadata survives both array-wrapped and plain object forms", () => {
  const base = {
    id: "oboard-mac",
    version: "0.1.1",
    addresses: [],
    connections: [],
  };

  const wrapped = normalizePeer(
    {
      ...base,
      metadata: [{ home: "https://www.oboard.fun/", scripts: ["fastfetch"] }],
    },
    "self",
  );
  expect(wrapped.home).toBe("https://www.oboard.fun/");
  expect(wrapped.scripts.length).toBe(1);
  expect(wrapped.isSelf).toBe(false);

  const plain = normalizePeer(
    {
      ...base,
      metadata: { home: "https://www.oboard.fun/", scripts: ["fastfetch"] },
    },
    "self",
  );
  expect(plain.home).toBe("https://www.oboard.fun/");

  const empty = normalizePeer({ ...base, metadata: [] }, "self");
  expect(empty.home).toBe(null);
  expect(empty.scripts).toEqual([]);
});

test("channels decode from JSON-encoded metadata strings", () => {
  const peer = normalizePeer(
    {
      id: "p1",
      version: "1",
      addresses: [],
      connections: [],
      metadata: {
        // The backend stores structured metadata as a JSON string in a String map.
        channels: '[{"id":"ch1","type":"shell","label":"Shell","state":"ready"}]',
      },
    },
    "self",
  );
  expect(peer.channels.length).toBe(1);
  expect(peer.channels[0].id).toBe("ch1");
  expect(peer.channels[0].label).toBe("Shell");
  expect(peer.channels[0].peerId).toBe("p1");
});

test("health derives from latency and loss, because backend quality is unset", () => {
  const make = (latency: number, loss: number) =>
    normalizeConnection({
      id: "a",
      peer_id: "p",
      last_seen: "0",
      quality: 0, // always 0 from the backend
      relay: 1,
      ports: [],
      metadata: [],
      latency_ms: [latency],
      latency_history: [],
      packets_sent: 0,
      packets_lost: 0,
      bytes_sent: "0",
      bytes_received: "0",
      last_ping_time: [],
      bandwidth_mbps: 0,
      packet_loss_rate: loss,
      nat_type: "Unknown",
    });

  // A fast clean link is near-perfect.
  expect(deriveHealth([make(10, 0)])).toBeGreaterThanOrEqual(95);
  // A slow clean link is still usable but not perfect.
  const slow = deriveHealth([make(400, 0)]);
  expect(slow).toBeGreaterThan(40);
  expect(slow).toBeLessThan(70);
  // Heavy loss dominates.
  const lossy = deriveHealth([make(10, 30)]);
  expect(lossy).toBeLessThan(20);
  // No links is zero, not a misleading 100.
  expect(deriveHealth([])).toBe(0);
});

test("status normalizes listeners, candidates, stun, and resolves self", () => {
  const status = normalizeStatus({
    peer_id: "self-id",
    status: "ok",
    listeners: ["udp://0.0.0.0:5668", "ws://0.0.0.0:5670"],
    known_peers: ["udp://1.2.3.4:10101", "quic://5.6.7.8:10104"],
    peers: [
      {
        id: "self-id",
        version: "0.1.1",
        metadata: {},
        addresses: ["udp://0.0.0.0:5668"],
        connections: [
          {
            id: "c1",
            peer_id: "other",
            last_seen: "100",
            quality: 0,
            relay: 1,
            ports: [],
            metadata: [],
            latency_ms: [50],
            latency_history: [50],
            packets_sent: 1,
            packets_lost: 0,
            bytes_sent: "0",
            bytes_received: "0",
            last_ping_time: [],
            bandwidth_mbps: 1.5,
            packet_loss_rate: 0,
            nat_type: "Unknown",
          },
        ],
      },
    ],
    peers_count: 1,
    routes: [{ target_peer_id: "x", next_hop: "y", hops: 2, timestamp: "1795592015724" }],
    stun: [
      {
        listener: "udp://0.0.0.0:5668",
        server: "stun.l.google.com:19302",
        mapped_address: "23.236.118.236:5668",
        public_address: "udp://23.236.118.236:5668",
        rtt_ms: 47,
        supports_rfc5780: false,
        updated_at: "1795059243479",
      },
    ],
  });

  expect(status.peerId).toBe("self-id");
  expect(status.listeners.length).toBe(2);
  expect(status.listeners[0].isWildcard).toBe(true);
  expect(status.knownPeers.length).toBe(2);
  expect(status.knownPeers[1].protocol).toBe("quic");

  expect(status.self).not.toBe(null);
  expect(status.self?.isSelf).toBe(true);
  // `connections` is the local node's own links, not every peer's.
  expect(status.connections.length).toBe(1);
  expect(status.connections[0].latency).toBe(50);

  expect(status.routes[0].hops).toBe(2);
  expect(status.routes[0].timestamp).toBe(1795592015724);

  expect(status.stun[0].rttMs).toBe(47);
  expect(status.stun[0].supportsRfc5780).toBe(false);
  expect(status.stun[0].updatedAt).toBe(1795059243479);
});

test("chat messages normalize text and attachments separately", () => {
  const text = normalizeChatMessage(
    {
      id: "m1",
      source_id: "peer-a",
      target_id: "broadcast",
      kind: "text",
      content: "hello",
      timestamp: 1795592015724,
    },
    "self",
  );
  expect(text?.text).toBe("hello");
  expect(text?.attachment).toBe(null);
  expect(text?.isSelf).toBe(false);

  const file = normalizeChatMessage(
    {
      id: "m2",
      source_id: "self",
      target_id: "peer-a",
      kind: "file",
      content: { id: "obj1", filename: "a.txt", type: "text/plain", size: 12 },
      timestamp: 1,
    },
    "self",
  );
  expect(file?.text).toBe("");
  expect(file?.attachment?.filename).toBe("a.txt");
  expect(file?.attachment?.size).toBe(12);
  expect(file?.isSelf).toBe(true);

  // An attachment message without a usable payload is dropped, not rendered empty.
  expect(
    normalizeChatMessage({ id: "m3", source_id: "a", kind: "image", content: null }, "self"),
  ).toBe(null);

  // Unknown kinds degrade to text rather than being lost.
  const weird = normalizeChatMessage(
    { id: "m4", source_id: "a", kind: "system", content: "note" },
    "self",
  );
  expect(weird?.kind).toBe("text");
});

test("UInt64 strings parse without precision surprises", () => {
  expect(parseU64("1795593335341")).toBe(1795593335341);
  expect(parseU64("0")).toBe(0);
  expect(parseU64("")).toBe(null);
  expect(parseU64(null)).toBe(null);
  expect(parseU64("not-a-number")).toBe(null);
  expect(parseU64(42)).toBe(42);
});

test("byte and bandwidth formatting use network base-1000 units", () => {
  expect(formatBytes(0)).toBe("0 B");
  expect(formatBytes(999)).toBe("999 B");
  expect(formatBytes(1000)).toBe("1.00 KB");
  expect(formatBytes(1_500_000)).toBe("1.50 MB");
  expect(formatBytes(null)).toBe("–");

  expect(formatBandwidth(0)).toBe("0 Mbps");
  expect(formatBandwidth(0.0927)).toBe("93 Kbps");
  expect(formatBandwidth(1.5)).toBe("1.50 Mbps");
  expect(formatBandwidth(1902.23)).toBe("1.90 Gbps");
  expect(formatBandwidth(null)).toBe("–");
});
