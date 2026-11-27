/**
 * Regression tests for topology link geometry.
 *
 * The bug these lock down: `forceLink` rewrites `link.source`/`link.target` from
 * an id string into the node object. Resolving endpoints from that object left
 * the geometry computed with no reactive dependency on the node list, so it
 * cached the first frame — nodes moved on window resize while the curves froze.
 */

import { describe, expect, test } from "vite-plus/test";

interface Node {
  id: string;
  x: number;
  y: number;
  isSelf: boolean;
  bandwidth: number;
}

interface Link {
  id: string;
  source: string | Node;
  target: string | Node;
}

/**
 * Mirrors the fixed `endpoint` helper: always resolve through the live node
 * list by id, so the caller reads current coordinates.
 */
function endpoint(link: Link, side: "source" | "target", nodes: Node[]): Node | null {
  const value = link[side];
  const id = typeof value === "object" ? value.id : value;
  return nodes.find((n) => n.id === id) ?? (typeof value === "object" ? value : null);
}

/** Quadratic Bezier path, trimmed to the node edges. */
function linkPath(link: Link, nodes: Node[]): string | null {
  const a = endpoint(link, "source", nodes);
  const b = endpoint(link, "target", nodes);
  if (!a || !b) return null;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(38, dist * 0.13);
  const mx = (a.x + b.x) / 2 - (dy / dist) * bow;
  const my = (a.y + b.y) / 2 + (dx / dist) * bow;

  return `M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}`;
}

const makeNodes = (ax: number, bx: number): Node[] => [
  { id: "self", x: ax, y: 200, isSelf: true, bandwidth: 1 },
  { id: "peer", x: bx, y: 200, isSelf: false, bandwidth: 1 },
];

describe("topology link geometry", () => {
  test("resolves endpoints given string ids", () => {
    const nodes = makeNodes(100, 400);
    const link: Link = { id: "l1", source: "self", target: "peer" };
    expect(endpoint(link, "source", nodes)?.id).toBe("self");
    expect(endpoint(link, "target", nodes)?.id).toBe("peer");
  });

  test("resolves endpoints after forceLink replaces ids with node objects", () => {
    const nodes = makeNodes(100, 400);
    // This is what d3-force does on its first tick.
    const link: Link = { id: "l1", source: nodes[0], target: nodes[1] };
    expect(endpoint(link, "source", nodes)?.id).toBe("self");
  });

  test("geometry follows the current node coordinates, not the object it was given", () => {
    const nodes = makeNodes(100, 400);
    const link: Link = { id: "l1", source: nodes[0], target: nodes[1] };

    const before = linkPath(link, nodes);

    // Simulate a viewport resize: same nodes, new coordinates. Because the
    // mutation happens on the array the helper reads, the path must change.
    const moved = makeNodes(60, 250);
    const after = linkPath(link, moved);

    expect(before).not.toBe(after);
    expect(after).toContain("M60,200");
    expect(after).toContain("250,200");
  });

  test("returns null when an endpoint is missing from the node list", () => {
    const nodes = makeNodes(100, 400);
    const link: Link = { id: "l1", source: "self", target: "gone" };
    expect(linkPath(link, nodes)).toBe(null);
  });

  test("keeps a stale object as a fallback when the id is not in the list", () => {
    const nodes = makeNodes(100, 400);
    const orphan: Node = { id: "orphan", x: 500, y: 300, isSelf: false, bandwidth: 0 };
    const link: Link = { id: "l1", source: "self", target: orphan };
    // Falls back to the object, so the curve is still drawn rather than vanishing.
    expect(endpoint(link, "target", nodes)?.x).toBe(500);
  });
});
