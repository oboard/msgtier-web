# CLAUDE.md

Guidance for working in `web/msgtier-web` (the MsgTier operations console).

## Stack

- **Framework**: Vue 3 — `<script setup lang="ts">` and the Composition API
- **Toolchain**: **Vite+** (`vp`) — bundles Vite, Rolldown, Vitest, Oxlint, Oxfmt
- **Styling**: Tailwind CSS + **DaisyUI themes** (the only colour source)
- **Routing**: Vue Router
- **Topology**: `d3-force` for the simulation; rendering is Vue, not D3 DOM manipulation

## Commands

```bash
pnpm exec vp dev      # dev server
pnpm exec vp check    # format + lint + type-check  (run before committing)
pnpm exec vp test     # Vitest
pnpm exec vp build    # production build
```

`vp dev|test|build` are Vite+ built-ins. Use `vpr <script>` for `package.json` scripts
(`vpr typecheck`).

## Layout

- `src/lib/` — pure, framework-free logic. **Unit tested**; keep it free of Vue imports.
- `src/stores/` — reactive state. `status.ts` owns the single status poller.
- `src/components/{ui,charts,layout,node}/` — presentational components.
- `src/views/` — one component per route.
- `tests/` — Vitest specs; `*.test.ts` next to nothing, kept in one folder.

## Rules that matter here

1. **Decode the wire format in one place.** `src/lib/normalize.ts` is the only module that
   knows how the MoonBit backend encodes data. Key quirks: `Option<T>` arrives as `[]`/`[x]`,
   `UInt64` as a decimal string, `packet_loss_rate` as a 0–100 integer, and peer metadata as
   JSON-encoded strings. Never re-implement this in a component, and add a regression test in
   `tests/normalize.test.ts` for any new field.
2. **Never fetch `/api/status` outside the store.** Read from `src/stores/status.ts`.
   Polling is adaptive and pauses on hidden tabs; a second timer defeats that.
3. **Colours come from DaisyUI tokens only.** Use the semantic classes/utilities defined in
   `src/style/app.css` (`panel`, `pill-*`, `text-muted`, `grid-table`, …) or DaisyUI's own
   `bg-base-*`/`text-primary` utilities. Do not add a bespoke palette or sniff
   `prefers-color-scheme` — charts read the resolved CSS variables instead.
4. **Format numbers through `src/lib/format.ts`.** It encodes unit knowledge (base-1000
   bytes, Mbps/Kbps/Gbps, percentage handling). Do not format inline.
5. **Charts render from Vue, not D3.** `TimeSeriesChart` computes paths; `TopologyMap` runs
   the simulation only when the topology _shape_ changes, so live metrics do not restart it.
6. **Sanitize before rendering HTML.** Chat markdown goes through `src/lib/markdown.ts`,
   which escapes input first and restricts link schemes. Never `v-html` raw input.

## Backend

`/api` proxies to `127.0.0.1:9000` **without path rewriting** — the backend serves
`/api/status`, `/api/ws`, etc. See `README.md` for the full endpoint list and the wire-format
quirks.
