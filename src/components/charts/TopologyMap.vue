<script setup lang="ts">
/**
 * TopologyMap — force-directed mesh view.
 *
 * Rendering is declarative (Vue templates); D3 is used only for the physics
 * simulation, zoom/pan, and drag. The previous version of this file drove every
 * element through D3 selections, which is why it needed a hand-maintained
 * position cache and re-ran the whole simulation on each status poll.
 *
 * Visuals are restored from the original design — grid canvas, glow filter,
 * radial gradient on the local node, curved links, per-link transport labels,
 * and zoom/drag — but every colour resolves from a DaisyUI theme variable, so a
 * theme switch recolours the map with no extra logic.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type Force,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { select } from "d3-selection";
import { zoom as d3zoom, type D3ZoomEvent, type ZoomBehavior } from "d3-zoom";
import { drag as d3drag } from "d3-drag";
import type { NodeStatus } from "../../types/model";
import { seriesColor } from "../../lib/palette";
import { t } from "../../lib/i18n";

interface Props {
  snapshot: NodeStatus | null;
  selectedId?: string | null;
}

const props = withDefaults(defineProps<Props>(), { selectedId: null });

const emit = defineEmits<{ (e: "select", peerId: string): void }>();

interface PortLink {
  protocol: string;
  src: number;
  dst: number;
}

interface GraphNode extends SimulationNodeDatum {
  id: string;
  label: string;
  isSelf: boolean;
  health: number;
  latency: number | null;
  loss: number;
  bandwidth: number;
  addressCount: number;
}

interface GraphLink extends SimulationLinkDatum<GraphNode> {
  id: string;
  source: string | GraphNode;
  target: string | GraphNode;
  latency: number | null;
  loss: number;
  relay: number;
  bandwidth: number;
  ports: PortLink[];
}

const host = ref<HTMLDivElement | null>(null);
const svgEl = ref<SVGSVGElement | null>(null);
const nodes = shallowRef<GraphNode[]>([]);
const links = shallowRef<GraphLink[]>([]);
const size = ref({ w: 800, h: 520 });
const hovered = ref<string | null>(null);

let sim: Simulation<GraphNode, GraphLink> | null = null;
let observer: ResizeObserver | null = null;
let rafId: number | null = null;
let zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> | null = null;

/** Pan/zoom transform, applied to the content group. */
const transform = ref({ x: 0, y: 0, k: 1 });

/**
 * Topology signature: node identity plus wiring. Unchanged across metric-only
 * updates, which is what keeps the simulation from restarting every poll.
 */
const signature = computed(() => {
  const s = props.snapshot;
  if (!s) return "";
  const ids = s.peers
    .map((p) => p.id)
    .sort()
    .join(",");
  const edges = (s.self?.connections ?? [])
    .map((c) => `${s.peerId}>${c.peerId}`)
    .sort()
    .join(",");
  return `${ids}|${edges}`;
});

function buildGraph(): void {
  const s = props.snapshot;
  if (!s || !host.value) {
    nodes.value = [];
    links.value = [];
    return;
  }

  const selfId = s.peerId;
  const { w, h } = size.value;
  const previous = new Map(nodes.value.map((n) => [n.id, n]));

  const connByPeer = new Map((s.self?.connections ?? []).map((c) => [c.peerId, c] as const));

  // Self occupies the centre; peers are seeded on a ring around it.
  const peerIndex = new Map(
    s.peers.filter((p) => p.id !== selfId).map((p, i) => [p.id, i] as const),
  );
  const peerTotal = Math.max(1, peerIndex.size);
  // Leave room for the node circle plus its label below it.
  const seedRx = Math.max(140, w * 0.34);
  const seedRy = Math.max(110, h * 0.38);

  const nextNodes: GraphNode[] = s.peers.map((peer) => {
    const prior = previous.get(peer.id);
    const conn = connByPeer.get(peer.id);
    const isSelf = peer.id === selfId;
    // Spread peers across a ring. For small meshes a horizontal fan reads
    // better than a vertical chain, so 1-2 peers are placed left and right.
    const idx = peerIndex.get(peer.id) ?? 0;
    // Start at 0 rad (to the right) so a two-peer mesh fans left/right rather
    // than stacking vertically. Three or more get a slight rotation so the
    // first node does not sit exactly on the horizontal axis.
    const angle =
      peerTotal <= 2
        ? (idx * Math.PI * 2) / peerTotal
        : (idx / peerTotal) * Math.PI * 2 - Math.PI / 3;
    return {
      id: peer.id,
      label: peer.id,
      isSelf,
      health: peer.health,
      latency: conn?.latency ?? null,
      loss: conn?.packetLossPct ?? 0,
      bandwidth: conn?.bandwidthMbps ?? 0,
      addressCount: peer.addresses.length,
      x: prior?.x ?? (isSelf ? w / 2 : w / 2 + Math.cos(angle) * seedRx),
      y: prior?.y ?? (isSelf ? h / 2 : h / 2 + Math.sin(angle) * seedRy),
      vx: prior?.vx ?? 0,
      vy: prior?.vy ?? 0,
    };
  });

  const nextLinks: GraphLink[] = [];
  for (const conn of s.self?.connections ?? []) {
    if (!nextNodes.some((n) => n.id === conn.peerId)) continue;
    nextLinks.push({
      id: `${selfId}--${conn.peerId}`,
      source: selfId,
      target: conn.peerId,
      latency: conn.latency,
      loss: conn.packetLossPct,
      relay: conn.relay,
      bandwidth: conn.bandwidthMbps,
      ports: conn.ports.map((p) => ({ protocol: p.protocol, src: p.src, dst: p.dst })),
    });
  }

  nodes.value = nextNodes;
  links.value = nextLinks;
  startSimulation();
}

/**
 * Radial positioning force.
 *
 * Pushes remote nodes toward a circle of `ringRadius()` around the centre so the
 * graph keeps a star shape instead of collapsing along the link spring's axis.
 */
function radialForce() {
  let strength = 0.9;
  let nodesRef: GraphNode[] = [];

  const force = (alpha: number) => {
    const cx = size.value.w / 2;
    const cy = size.value.h / 2;
    const { rx, ry } = ringRadii();

    for (const node of nodesRef) {
      if (node.isSelf) continue;

      const dx = (node.x ?? cx) - cx;
      const dy = (node.y ?? cy) - cy;

      // Normalise to the ellipse's unit circle, then push radially at that
      // angle so the node settles on the ellipse rather than a circle.
      const angle = Math.atan2(dy, dx);
      const targetX = cx + Math.cos(angle) * rx;
      const targetY = cy + Math.sin(angle) * ry;

      node.vx = (node.vx ?? 0) + (targetX - (node.x ?? cx)) * strength * alpha * 0.5;
      node.vy = (node.vy ?? 0) + (targetY - (node.y ?? cy)) * strength * alpha * 0.5;
    }
  };

  force.initialize = (n: GraphNode[]) => {
    nodesRef = n;
  };
  force.strength = (s: number) => {
    strength = s;
    return force;
  };

  return force as unknown as Force<GraphNode, undefined>;
}

/**
 * Ellipse axes for the peer ring.
 *
 * The topology panel is wide and comparatively short, so a circle either wastes
 * horizontal space or overflows vertically. Peers are placed on an ellipse that
 * fills the available area, minus room for the node circle and its label.
 */
function ringRadii(): { rx: number; ry: number } {
  const { w, h } = size.value;
  return {
    rx: Math.max(140, w * 0.34),
    // Vertical room is tighter: leave space for the circle plus its label.
    ry: Math.max(110, h * 0.38),
  };
}

function startSimulation(): void {
  sim?.stop();
  if (nodes.value.length === 0) return;

  sim = forceSimulation(nodes.value)
    .force(
      "link",
      forceLink<GraphNode, GraphLink>(links.value)
        .id((d) => d.id)
        .distance(Math.max(160, Math.min(size.value.w, size.value.h) * 0.5))
        .strength(0.06),
    )
    .force("charge", forceManyBody().strength(-2600))
    .force("center", forceCenter(size.value.w / 2, size.value.h / 2))
    .force(
      "collide",
      forceCollide<GraphNode>()
        .radius((d) => radius(d) + 22)
        .strength(0.8),
    )
    // Hold each peer on a ring around the pinned centre. Without this the
    // link spring collapses every peer onto the vertical axis.
    .force("radial", radialForce())
    .alpha(1)
    .alphaDecay(0.022)
    .on("tick", () => {
      // Keep the local node anchored; only peers move.
      const self = nodes.value.find((n) => n.isSelf);
      if (self) {
        self.fx = size.value.w / 2;
        self.fy = size.value.h / 2;
      }
      scheduleFrame();
    });

  scheduleFrame();
}

function scheduleFrame(): void {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    nodes.value = [...nodes.value];
  });
}

/* ------------------------------------------------------------------ helpers --- */

function radius(node: GraphNode): number {
  if (node.isSelf) return 44;
  // Larger nodes so metrics are readable at a glance; bandwidth scales it a bit
  // so a busy peer reads as a hub.
  return 30 + Math.min(10, Math.log10(node.bandwidth + 1) * 6);
}

/** Transport colour: one DaisyUI series token per protocol, stable per name. */
const PROTOCOLS = ["udp", "tcp", "ws", "wss", "quic"];
function protocolColor(protocol: string): string {
  const i = PROTOCOLS.indexOf(protocol.toLowerCase());
  return seriesColor(i >= 0 ? i : PROTOCOLS.length);
}

function linkColor(link: GraphLink): string {
  if (link.loss >= 5 || (link.latency !== null && link.latency >= 500)) {
    return "var(--color-error)";
  }
  if (link.loss >= 1 || (link.latency !== null && link.latency >= 200)) {
    return "var(--color-warning)";
  }
  return "var(--color-success)";
}

function nodeColor(node: GraphNode): string {
  if (node.isSelf) return "var(--color-primary)";
  if (node.health >= 85) return "var(--color-success)";
  if (node.health >= 65) return "var(--color-info)";
  if (node.health >= 40) return "var(--color-warning)";
  return "var(--color-error)";
}

function linkWidth(link: GraphLink): number {
  return Math.min(4, 1.6 + Math.log10(link.bandwidth + 1) * 1.1);
}

function nodeX(n: GraphNode): number {
  return n.x ?? size.value.w / 2;
}

function nodeY(n: GraphNode): number {
  return n.y ?? size.value.h / 2;
}

/**
 * Resolve a link endpoint to the *current* node object.
 *
 * `forceLink` rewrites `link.source` / `link.target` from an id string into the
 * node object on its first run. Returning that object directly would read `x`/`y`
 * off a plain object and, more importantly, never touch `nodes.value` — so the
 * geometry computed below would have no reactive dependency on the simulation
 * and would cache the very first frame, leaving link paths frozen while nodes
 * moved. Resolving through `nodes.value` by id keeps both in sync.
 */
function endpoint(link: GraphLink, side: "source" | "target"): GraphNode | null {
  const v = link[side];
  const id = typeof v === "object" ? v.id : v;
  return nodes.value.find((n) => n.id === id) ?? (typeof v === "object" ? v : null);
}

/**
 * Curved link geometry.
 *
 * A slight outward bow separates parallel links in both directions and reads
 * as a connection rather than a divider line.
 */
const linkGeometry = computed(() =>
  links.value
    .map((link) => {
      const a = endpoint(link, "source");
      const b = endpoint(link, "target");
      if (!a || !b) return null;

      const x1 = nodeX(a);
      const y1 = nodeY(a);
      const x2 = nodeX(b);
      const y2 = nodeY(b);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy) || 1;

      // Bow perpendicular to the chord.
      const bow = Math.min(38, dist * 0.13);
      const mx = (x1 + x2) / 2 - (dy / dist) * bow;
      const my = (y1 + y2) / 2 + (dx / dist) * bow;

      // Trim the curve so it starts/ends at the node edges, not the centres.
      const ra = radius(a);
      const rb = radius(b);
      const angA = Math.atan2(my - y1, mx - x1);
      const angB = Math.atan2(my - y2, mx - x2);

      const nx = -dy / dist;
      const ny = dx / dist;

      // One label per link, not one per port pair.
      //
      // A node pair commonly carries four transports, so a chip per port pair
      // put four cramped labels on a short curve — they overlapped, repeated
      // the same port numbers, and read as noise. The graph's job is to show
      // *which* peers are wired and how healthy the link is; the per-port
      // breakdown lives in the peer detail panel.
      //
      // The label therefore shows only:
      //   - one colour dot per distinct transport (identity, compact)
      //   - the link's latency (the metric an operator scans for)
      const protocols = [...new Set(link.ports.map((p) => p.protocol))].slice(0, 4);

      // Compose the label: latency text plus one dot per transport.
      const latencyText =
        link.latency === null
          ? ""
          : link.latency < 1000
            ? `${Math.round(link.latency)}ms`
            : `${(link.latency / 1000).toFixed(1)}s`;

      // The label exists to report latency; transport dots only accompany it.
      // A link with no measured latency therefore gets no label at all, rather
      // than a lone floating dot.
      const hasLabel = latencyText !== "";

      const DOT_SPACING = 8;
      const TEXT_WIDTH = latencyText.length * 5.6;
      const PADDING = 7;

      const dotsWidth = protocols.length * DOT_SPACING;
      const labelWidth = dotsWidth + TEXT_WIDTH + PADDING * 2;
      const labelLeft = -labelWidth / 2;
      const textX = labelLeft + PADDING + dotsWidth + (protocols.length > 0 ? 3 : 0);

      // Apex of the quadratic Bezier (t = 0.5).
      const apexX = (x1 + 2 * mx + x2) / 4;
      const apexY = (y1 + 2 * my + y2) / 4;

      // Push the label off the line so it never sits on top of the stroke.
      const labelGap = 15;
      const labelX = apexX + nx * labelGap;
      const labelY = apexY + ny * labelGap;

      return {
        id: link.id,
        path: `M${(x1 + Math.cos(angA) * ra).toFixed(1)},${(y1 + Math.sin(angA) * ra).toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${(x2 + Math.cos(angB) * rb).toFixed(1)},${(y2 + Math.sin(angB) * rb).toFixed(1)}`,
        hasLabel,
        labelX,
        labelY,
        labelWidth,
        labelLeft,
        textX,
        dotSpacing: DOT_SPACING,
        protocols,
        latencyText,
        latency: link.latency,
        loss: link.loss,
        relay: link.relay,
        bandwidth: link.bandwidth,
        ports: link.ports,
        color: linkColor(link),
        width: linkWidth(link),
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null),
);

const renderedNodes = computed(() =>
  nodes.value.map((n) => ({
    id: n.id,
    label: n.label,
    x: nodeX(n),
    y: nodeY(n),
    r: radius(n),
    isSelf: n.isSelf,
    health: n.health,
    latency: n.latency,
    color: nodeColor(n),
  })),
);

const activeId = computed(() => hovered.value ?? props.selectedId);

/** Protocol legend, only for transports actually present. */
const protocolLegend = computed(() => {
  const seen = new Set<string>();
  for (const l of links.value) for (const p of l.ports) seen.add(p.protocol);
  return [...seen].map((p) => ({ protocol: p, color: protocolColor(p) }));
});

/* ------------------------------------------------------------ interactions --- */

function installZoom(): void {
  if (!svgEl.value) return;

  zoomBehavior = d3zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.35, 3])
    .on("zoom", (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
      transform.value = {
        x: event.transform.x,
        y: event.transform.y,
        k: event.transform.k,
      };
    });

  select(svgEl.value).call(zoomBehavior).on("dblclick.zoom", null);
}

function installDrag(): void {
  if (!svgEl.value) return;

  const behavior = d3drag<SVGGElement, GraphNode>()
    .on("start", (event, d) => {
      if (!sim) return;
      if (!event.active) sim.alphaTarget(0.25).restart();
      d.fx = d.x;
      d.fy = d.y;
    })
    .on("drag", (event, d) => {
      d.fx = event.x;
      d.fy = event.y;
      scheduleFrame();
    })
    .on("end", (event, d) => {
      if (!sim) return;
      if (!event.active) sim.alphaTarget(0);
      // Release the node so the layout can settle again.
      d.fx = null;
      d.fy = null;
    });

  select(svgEl.value).selectAll<SVGGElement, GraphNode>("g[data-node]").call(behavior);
}

watch(signature, () => buildGraph());

watch(
  () => [size.value.w, size.value.h],
  ([w, h]) => {
    if (!sim) return;
    sim.force("center", forceCenter(w / 2, h / 2));
    sim.force("x", forceX(w / 2).strength(0.03));
    sim.force("y", forceY(h / 2).strength(0.03));
    sim.alpha(0.3).restart();
  },
);

// Re-bind drag whenever the node set changes, since the DOM nodes are new.
watch(renderedNodes, () => {
  requestAnimationFrame(() => installDrag());
});

onMounted(() => {
  if (!host.value) return;

  observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      size.value = {
        w: Math.max(320, entry.contentRect.width),
        h: Math.max(300, entry.contentRect.height),
      };
    }
  });
  observer.observe(host.value);

  size.value = {
    w: Math.max(320, host.value.clientWidth),
    h: Math.max(300, host.value.clientHeight),
  };

  installZoom();
  buildGraph();
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  sim?.stop();
  sim = null;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
});

function resetView(): void {
  transform.value = { x: 0, y: 0, k: 1 };
  if (svgEl.value && zoomBehavior) {
    select(svgEl.value).call(zoomBehavior.transform, {
      x: 0,
      y: 0,
      k: 1,
    } as never);
  }
}
</script>

<template>
  <div ref="host" class="relative w-full h-full overflow-hidden bg-base-200">
    <svg
      ref="svgEl"
      :width="size.w"
      :height="size.h"
      :viewBox="`0 0 ${size.w} ${size.h}`"
      class="block cursor-grab active:cursor-grabbing touch-none"
    >
      <defs>
        <!-- Infinite-canvas grid, drawn in screen space so it does not scale
             with the content transform. -->
        <pattern id="topo-grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path
            d="M 40 0 L 0 0 0 40"
            fill="none"
            stroke="var(--color-base-content)"
            stroke-opacity="0.06"
            stroke-width="0.5"
          />
        </pattern>

        <!-- Soft glow for links and active nodes. -->
        <filter id="topo-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        <!-- Local node fill. -->
        <radialGradient id="topo-self" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stop-color="var(--color-primary)" stop-opacity="0.35" />
          <stop offset="100%" stop-color="var(--color-primary)" stop-opacity="0.05" />
        </radialGradient>

        <!-- Remote node fill. -->
        <radialGradient id="topo-peer" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stop-color="var(--color-base-100)" />
          <stop offset="100%" stop-color="var(--color-base-200)" />
        </radialGradient>
      </defs>

      <rect :width="size.w" :height="size.h" fill="url(#topo-grid)" />

      <g :transform="`translate(${transform.x},${transform.y}) scale(${transform.k})`">
        <!-- links -->
        <g>
          <g v-for="l in linkGeometry" :key="l.id">
            <path
              :d="l.path"
              fill="none"
              :stroke="l.color"
              :stroke-width="l.width"
              stroke-linecap="round"
              stroke-opacity="0.75"
              filter="url(#topo-glow)"
            />

            <!--
              One compact label per link: a colour dot per distinct transport
              plus the latency. Capped at 4 dots so a link with many transports
              stays a fixed width; the full port breakdown is in the detail panel.
            -->
            <g v-if="l.hasLabel" :transform="`translate(${l.labelX},${l.labelY})`">
              <rect
                :x="l.labelLeft"
                y="-8"
                :width="l.labelWidth"
                height="16"
                rx="4"
                fill="var(--color-base-100)"
                stroke="var(--color-base-300)"
                stroke-width="1"
                opacity="0.96"
              />
              <circle
                v-for="(p, pi) in l.protocols"
                :key="`${l.id}-${p}`"
                :cx="l.labelLeft + 7 + pi * l.dotSpacing"
                cy="0"
                r="2.5"
                :fill="protocolColor(p)"
              />
              <text
                :x="l.textX"
                dy="3.5"
                fill="var(--color-base-content)"
                fill-opacity="0.7"
                style="font-size: 9px; font-family: var(--font-mono)"
              >
                {{ l.latencyText }}
              </text>
            </g>
          </g>
        </g>

        <!-- nodes -->
        <g>
          <g
            v-for="n in renderedNodes"
            :key="n.id"
            :data-node="n.id"
            class="cursor-pointer"
            :transform="`translate(${n.x},${n.y})`"
            @mouseenter="hovered = n.id"
            @mouseleave="hovered = null"
            @click="emit('select', n.id)"
          >
            <!-- selection halo -->
            <circle
              v-if="activeId === n.id"
              :r="n.r + 10"
              fill="none"
              :stroke="n.color"
              stroke-width="1.5"
              stroke-opacity="0.5"
              stroke-dasharray="4 4"
            />

            <!-- body -->
            <circle
              :r="n.r"
              :fill="n.isSelf ? 'url(#topo-self)' : 'url(#topo-peer)'"
              :stroke="n.color"
              :stroke-width="n.isSelf ? 2.5 : 1.75"
              :filter="activeId === n.id ? 'url(#topo-glow)' : undefined"
            />

            <!-- health ring: proportion of the circumference -->
            <circle
              v-if="!n.isSelf"
              :r="n.r - 7"
              fill="none"
              :stroke="n.color"
              stroke-width="2.5"
              stroke-opacity="0.85"
              :stroke-dasharray="`${(n.health / 100) * 2 * Math.PI * (n.r - 7)} ${2 * Math.PI * (n.r - 7)}`"
              transform="rotate(-90)"
              stroke-linecap="round"
            />

            <!-- self marker -->
            <circle
              v-if="n.isSelf"
              :r="n.r - 16"
              fill="none"
              :stroke="n.color"
              stroke-opacity="0.45"
              stroke-width="1.5"
              stroke-dasharray="3 3"
            />
            <text
              v-if="n.isSelf"
              text-anchor="middle"
              dy="3.5"
              :fill="n.color"
              style="font-size: 11px; font-weight: 700; letter-spacing: 0.8px"
            >
              SELF
            </text>

            <!-- health score and latency, both inside the node -->
            <template v-else>
              <text
                text-anchor="middle"
                dy="-1"
                fill="var(--color-base-content)"
                fill-opacity="0.9"
                style="font-size: 15px; font-family: var(--font-mono); font-weight: 700"
              >
                {{ n.health }}
              </text>
              <text
                v-if="n.latency !== null"
                text-anchor="middle"
                dy="13"
                :fill="n.color"
                fill-opacity="0.95"
                style="font-size: 9.5px; font-family: var(--font-mono)"
              >
                {{
                  n.latency < 1000
                    ? `${Math.round(n.latency)}ms`
                    : `${(n.latency / 1000).toFixed(1)}s`
                }}
              </text>
            </template>

            <!-- label -->
            <text
              text-anchor="middle"
              :y="n.r + 17"
              :fill="activeId === n.id ? 'var(--color-base-content)' : 'var(--color-base-content)'"
              :fill-opacity="activeId === n.id ? 1 : 0.55"
              style="font-size: 11px; font-family: var(--font-mono)"
            >
              {{ n.label.length > 20 ? `${n.label.slice(0, 19)}…` : n.label }}
            </text>
          </g>
        </g>
      </g>
    </svg>

    <!-- legend -->
    <div
      class="absolute bottom-2 left-2 right-2 flex flex-wrap items-end justify-between gap-2 pointer-events-none"
    >
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="flex items-center gap-1 text-[10px] text-base-content/50">
          <span class="size-2 rounded-full bg-primary" /> {{ t("topology.thisNode") }}
        </span>
        <span class="flex items-center gap-1 text-[10px] text-base-content/50">
          <span class="size-2 rounded-full bg-success" /> {{ t("topology.healthy") }}
        </span>
        <span class="flex items-center gap-1 text-[10px] text-base-content/50">
          <span class="size-2 rounded-full bg-warning" /> {{ t("topology.degraded") }}
        </span>
        <span class="flex items-center gap-1 text-[10px] text-base-content/50">
          <span class="size-2 rounded-full bg-error" /> {{ t("topology.poor") }}
        </span>
        <span
          v-for="p in protocolLegend"
          :key="p.protocol"
          class="flex items-center gap-1 text-[10px] text-base-content/50"
        >
          <span class="size-2 rounded-sm" :style="{ background: p.color }" />
          <span class="font-mono uppercase">{{ p.protocol }}</span>
        </span>
      </div>

      <button
        class="btn btn-xs btn-ghost pointer-events-auto"
        title="Reset zoom"
        @click.stop="resetView"
      >
        {{ t("topology.resetView") }}
      </button>
    </div>

    <div
      v-if="renderedNodes.length === 0"
      class="absolute inset-0 flex items-center justify-center text-xs text-base-content/40"
    >
      {{ t("topology.noPeersToMap") }}
    </div>
  </div>
</template>
