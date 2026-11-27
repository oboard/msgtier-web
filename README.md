# MsgTier Web

The operations console for MsgTier — a decentralized P2P messaging network.

## Stack

| Concern        | Choice                                                      |
| -------------- | ----------------------------------------------------------- |
| Framework      | Vue 3 (`<script setup>`, Composition API)                   |
| Toolchain      | **Vite+** (`vp` CLI: Vite, Rolldown, Vitest, Oxlint, Oxfmt) |
| Styling        | Tailwind CSS + **DaisyUI themes**                           |
| Routing        | Vue Router                                                  |
| Topology graph | `d3-force` (simulation only — no D3 DOM binding)            |
| Tests          | Vitest (via `vite-plus/test`)                               |

Everything runs through the `vp` CLI. Vite+ bundles the compiler, bundler, test runner,
linter, and formatter, so there are no separate ESLint/Prettier/standalone-Vite configs.

## Commands

```bash
pnpm install          # install dependencies
pnpm exec vp dev      # dev server
pnpm exec vp check    # format + lint + type-check
pnpm exec vp test     # unit tests
pnpm exec vp build    # production build -> dist/
pnpm exec vp preview  # preview the production build
```

`vp dev`, `vp test`, `vp build` are Vite+ **built-ins**. To run a `package.json` script
instead, use `vpr <script>` (e.g. `vpr typecheck`).

## Backend contract

The dev server proxies `/api` to `http://127.0.0.1:9000` without rewriting paths, because
the backend registers its routes as `/api/...`, including the WebSocket at `/api/ws`.

| Endpoint                 | Method | Purpose                                         |
| ------------------------ | ------ | ----------------------------------------------- |
| `/api/status`            | GET    | Node state: peers, connections, routes, STUN    |
| `/api/ws`                | WS     | Live chat frames; `ping` → `pong` heartbeat     |
| `/api/chat/messages`     | GET    | Paged history (`peer`, `limit`, `before`)       |
| `/api/channels/chat`     | POST   | Agent channel turn (single JSON response)       |
| `/api/object`            | POST   | Upload an attachment                            |
| `/api/object/:id`        | GET    | Download an attachment                          |
| `/api/object/register`   | POST   | Share a server-side path without uploading      |
| `/api/config`            | GET    | Static + hot configuration                      |
| `/api/config/hot-reload` | POST   | Apply a config patch                            |
| `/api/send`              | POST   | Run a remote script (headers: `target`, `kind`) |
| `/api/port_scan/*`       | GET    | Local / peer listening ports                    |
| `/api/port_mappings`     | CRUD   | Persisted port-forward rules                    |

### Wire-format quirks this app must respect

These are not preferences — they are what the backend actually sends. `src/lib/normalize.ts`
is the single place that handles them, with regression tests in `tests/normalize.test.ts`.

- **`Option<T>` serializes as an array.** `Some x` → `[x]`, `None` → `[]`. So `latency_ms`
  arrives as `[166]`, not `166`. Treating it as a number makes arithmetic concatenate
  (`sum + [166]` → `"…166"`), which previously produced a nonsense average latency.
- **`UInt64` serializes as a decimal string.** Convert with `Number.parseInt`.
- **`packet_loss_rate` is a 0–100 integer percentage**, not a 0–1 ratio.
- **`quality` is present but never populated** (always `0`), so health is derived locally
  from latency and loss.
- **Structured peer metadata is a JSON-encoded string** inside a `Map[String, String]`
  value, so `channels` can be `[]` or `"[]"`.
- **Channel conversation keys** are `channel::<peerId>::<channelId>`.
- **`/api/channels/chat` is not a streaming endpoint.** It returns one JSON body.

## Pages

- **Overview** — KPI row, throughput/latency timelines, per-peer health table.
- **Topology** — force-directed mesh, NAT/STUN public addresses, listener endpoints, peer
  candidate pool.
- **Connections** — sortable per-link table and the routing table.
- **Chat** — conversation list, paginated history, attachments, agent channels.
- **Node** — port forwarding, script runner, configuration editor.

## Architecture

```
src/
├── lib/           # pure, framework-free logic (unit tested)
│   ├── normalize.ts   # wire -> model decoding; the only place that knows the quirks
│   ├── format.ts      # all unit formatting
│   ├── api.ts         # typed HTTP client
│   ├── chat.ts        # WebSocket client + history + channel requests
│   ├── markdown.ts    # sanitized chat markdown
│   ├── conversation.ts# channel key helpers
│   └── palette.ts     # series colours resolved from DaisyUI variables
├── stores/        # reactive state
│   ├── status.ts      # the single status poller + rolling history
│   └── theme.ts       # DaisyUI theme selection
├── components/
│   ├── ui/            # Panel, Metric, Meter, Pill, Sparkline, EmptyState
│   ├── charts/        # TimeSeriesChart, TopologyMap
│   ├── layout/        # SideNav, StatusBar, PageHeader
│   └── node/          # PortForwardsPanel, ScriptRunnerPanel, ConfigPanel
└── views/         # one per route
```

Two rules keep this from regressing into the previous design:

1. **One poller.** `stores/status.ts` owns `/api/status`. Components read from it and never
   fetch it themselves. Polling adapts (2 s visible, 30 s hidden, backoff on failure) and
   pauses when the tab is hidden.
2. **One theme source.** Colours come from DaisyUI's semantic tokens only. Charts read the
   resolved CSS variables, so they follow the active theme instead of sniffing
   `prefers-color-scheme` independently.

## Theming

Themes are DaisyUI themes, declared with the `@plugin "daisyui/theme"` block in
`src/style/app.css`. `ops-dark` (default) and `ops-light` are the app's own; `dim`, `night`,
`corporate`, and `light` are DaisyUI built-ins available from the picker.

Switching a theme only sets `data-theme` on `<html>`. To add one, declare another
`@plugin "daisyui/theme"` block, add it to the `themes:` list, and append it to `THEMES` in
`src/stores/theme.ts`.
