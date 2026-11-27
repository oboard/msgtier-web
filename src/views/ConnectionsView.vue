<script setup lang="ts">
/**
 * Connections — the per-link and routing detail.
 *
 * Values come from the normalized model, so latency is a number (not the
 * one-element array the backend sends for `Int?`) and packet loss is displayed
 * as the 0-100 percentage the backend already computes.
 */
import { computed, ref } from "vue";
import PageHeader from "../components/layout/PageHeader.vue";
import Panel from "../components/ui/Panel.vue";
import Pill from "../components/ui/Pill.vue";
import Meter from "../components/ui/Meter.vue";
import Sparkline from "../components/ui/Sparkline.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import { connections, peerHistoryRef, statusRef } from "../stores/status";
import {
  formatBandwidth,
  formatBytes,
  formatClock,
  formatLatency,
  formatPercent,
  formatRelative,
  latencyTone,
  lossTone,
  shortenId,
  toneTextClass,
} from "../lib/format";
import { t } from "../lib/i18n";

type SortKey = "peer" | "latency" | "loss" | "bandwidth" | "relay";

const sortKey = ref<SortKey>("latency");
const sortAsc = ref(true);

function setSort(key: SortKey): void {
  if (sortKey.value === key) {
    sortAsc.value = !sortAsc.value;
  } else {
    sortKey.value = key;
    sortAsc.value = key === "peer";
  }
}

const rows = computed(() => {
  const list = connections.value.map((conn) => {
    const peer = statusRef.value?.peers.find((p) => p.id === conn.peerId);
    return { conn, peer };
  });

  const dir = sortAsc.value ? 1 : -1;
  return list.sort((a, b) => {
    switch (sortKey.value) {
      case "peer":
        return a.conn.peerId.localeCompare(b.conn.peerId) * dir;
      case "latency":
        return ((a.conn.latency ?? Infinity) - (b.conn.latency ?? Infinity)) * dir;
      case "loss":
        return (a.conn.packetLossPct - b.conn.packetLossPct) * dir;
      case "bandwidth":
        return (a.conn.bandwidthMbps - b.conn.bandwidthMbps) * dir;
      case "relay":
        return (a.conn.relay - b.conn.relay) * dir;
      default:
        return 0;
    }
  });
});

const routes = computed(() => statusRef.value?.routes ?? []);

const directLinks = computed(() => connections.value.filter((c) => c.relay <= 1).length);
const relayedLinks = computed(() => connections.value.filter((c) => c.relay > 1).length);

/** Total bytes moved, summed from both directions. */
const totalBytes = computed(() =>
  connections.value.reduce((s, c) => s + c.bytesSent + c.bytesReceived, 0),
);

/** Distinct transports in use, read from each link's NAT port pairs. */
const transportUsage = computed(() => {
  const counts = new Map<string, number>();
  for (const conn of connections.value) {
    const protos = new Set(conn.ports.map((p) => p.protocol));
    for (const p of protos) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([protocol, count]) => ({ protocol, count }))
    .sort((a, b) => b.count - a.count);
});

function sortIndicator(key: SortKey): string {
  if (sortKey.value !== key) return "";
  return sortAsc.value ? "↑" : "↓";
}

/** Peer address count, shown as a proxy for reachability options. */
function addressCount(peerId: string): number {
  return statusRef.value?.peers.find((p) => p.id === peerId)?.addresses.length ?? 0;
}
</script>

<template>
  <div>
    <PageHeader :title="t('connections.title')" :description="t('connections.description')" />

    <!-- Summary strip -->
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2.5 mb-3">
      <div class="card bg-base-100 border border-base-300 px-3.5 py-2.5">
        <p class="text-[10px] uppercase tracking-wide text-base-content/40">
          {{ t("connections.activeLinks") }}
        </p>
        <p class="text-[19px] font-semibold text-base-content tabular leading-tight">
          {{ connections.length }}
        </p>
      </div>
      <div class="card bg-base-100 border border-base-300 px-3.5 py-2.5">
        <p class="text-[10px] uppercase tracking-wide text-base-content/40">
          {{ t("connections.directRelayed") }}
        </p>
        <p class="text-[19px] font-semibold tabular leading-tight">
          <span class="text-success">{{ directLinks }}</span>
          <span class="text-base-content/40 text-[13px] mx-1">/</span>
          <span class="text-warning">{{ relayedLinks }}</span>
        </p>
      </div>
      <div class="card bg-base-100 border border-base-300 px-3.5 py-2.5">
        <p class="text-[10px] uppercase tracking-wide text-base-content/40">
          {{ t("connections.routeEntries") }}
        </p>
        <p class="text-[19px] font-semibold text-base-content tabular leading-tight">
          {{ routes.length }}
        </p>
      </div>
      <div class="card bg-base-100 border border-base-300 px-3.5 py-2.5">
        <p class="text-[10px] uppercase tracking-wide text-base-content/40">
          {{ t("connections.bytesMoved") }}
        </p>
        <p class="text-[19px] font-semibold text-base-content tabular leading-tight">
          {{ formatBytes(totalBytes) }}
        </p>
      </div>
    </div>

    <!-- Links table -->
    <Panel :title="t('connections.links')" :subtitle="t('connections.linksSubtitle')" flush>
      <EmptyState
        v-if="rows.length === 0"
        :title="t('connections.noConnections')"
        :description="t('connections.noConnectionsDesc')"
      >
        <template #icon>
          <path d="M9 12h6M10.5 8.5H8a3.5 3.5 0 000 7h2.5M13.5 8.5H16a3.5 3.5 0 010 7h-2.5" />
        </template>
      </EmptyState>

      <div v-else class="overflow-x-auto">
        <table class="table table-sm">
          <thead>
            <tr>
              <th class="cursor-pointer select-none" @click="setSort('peer')">
                {{ t("connections.colPeer") }}
                <span class="text-primary">{{ sortIndicator("peer") }}</span>
              </th>
              <th class="cursor-pointer select-none text-right" @click="setSort('latency')">
                {{ t("connections.colLatency") }}
                <span class="text-primary">{{ sortIndicator("latency") }}</span>
              </th>
              <th class="text-center hidden sm:table-cell">{{ t("connections.colTrend") }}</th>
              <th class="cursor-pointer select-none text-right" @click="setSort('loss')">
                {{ t("connections.colLoss") }}
                <span class="text-primary">{{ sortIndicator("loss") }}</span>
              </th>
              <th class="hidden md:table-cell">{{ t("connections.colLossBar") }}</th>
              <th class="cursor-pointer select-none text-right" @click="setSort('bandwidth')">
                {{ t("connections.colThroughput") }}
                <span class="text-primary">{{ sortIndicator("bandwidth") }}</span>
              </th>
              <th class="text-right hidden lg:table-cell">{{ t("connections.colSent") }}</th>
              <th class="text-right hidden lg:table-cell">{{ t("connections.colReceived") }}</th>
              <th class="text-right hidden xl:table-cell">{{ t("connections.colPackets") }}</th>
              <th class="cursor-pointer select-none text-center" @click="setSort('relay')">
                {{ t("connections.colRelay") }}
                <span class="text-primary">{{ sortIndicator("relay") }}</span>
              </th>
              <th class="text-right hidden md:table-cell">{{ t("connections.colLastPing") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ conn, peer } in rows" :key="conn.id">
              <td>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span
                      class="size-1.5 rounded-full shrink-0"
                      :class="conn.relay <= 1 ? 'bg-success' : 'bg-warning'"
                    />
                    <span
                      class="font-mono text-[12px] text-base-content truncate"
                      :title="conn.peerId"
                    >
                      {{ conn.peerId }}
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5 mt-0.5 pl-3">
                    <span class="text-[10px] text-base-content/40">
                      {{ addressCount(conn.peerId) }} {{ t("connections.addrs") }}
                    </span>
                    <span class="text-[10px] text-base-content/40">·</span>
                    <span class="text-[10px] text-base-content/40 truncate" :title="conn.id">
                      {{ shortenId(conn.id, 6, 4) }}
                    </span>
                  </div>
                </div>
              </td>

              <td
                class="font-mono tabular-nums text-xs text-right"
                :class="toneTextClass(latencyTone(conn.latency))"
              >
                {{ formatLatency(conn.latency) }}
              </td>

              <td class="text-center hidden sm:table-cell">
                <div class="flex justify-center">
                  <Sparkline
                    :data="peerHistoryRef[conn.peerId]?.latency ?? conn.latencyHistory"
                    :tone="latencyTone(conn.latency)"
                    :width="60"
                    :height="15"
                  />
                </div>
              </td>

              <td
                class="font-mono tabular-nums text-xs text-right"
                :class="toneTextClass(lossTone(conn.packetLossPct))"
              >
                {{ formatPercent(conn.packetLossPct) }}
              </td>

              <td class="hidden md:table-cell">
                <div class="w-20">
                  <Meter :value="conn.packetLossPct" :tone="lossTone(conn.packetLossPct)" />
                </div>
              </td>

              <td class="font-mono tabular-nums text-xs text-right text-base-content/80">
                {{ formatBandwidth(conn.bandwidthMbps) }}
              </td>

              <td
                class="font-mono tabular-nums text-xs text-right text-base-content/40 hidden lg:table-cell"
              >
                {{ formatBytes(conn.bytesSent) }}
              </td>
              <td
                class="font-mono tabular-nums text-xs text-right text-base-content/40 hidden lg:table-cell"
              >
                {{ formatBytes(conn.bytesReceived) }}
              </td>

              <td
                class="font-mono tabular-nums text-xs text-right text-base-content/40 hidden xl:table-cell"
              >
                <span :title="`${conn.packetsSent} sent, ${conn.packetsLost} lost`">
                  {{
                    formatPercent(
                      conn.packetsSent > 0 ? (conn.packetsLost / conn.packetsSent) * 100 : 0,
                      2,
                    )
                  }}
                </span>
              </td>

              <td class="text-center">
                <Pill :tone="conn.relay <= 1 ? 'ok' : conn.relay <= 2 ? 'info' : 'warn'" mono>
                  {{ conn.relay <= 1 ? t("common.direct") : `${conn.relay}h` }}
                </Pill>
              </td>

              <td
                class="font-mono tabular-nums text-xs text-right text-base-content/40 hidden md:table-cell"
              >
                {{ formatRelative(conn.lastPing ?? conn.lastSeen) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <template #footer>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-base-content/40">
          <span>
            {{ t("connections.transports") }}:
            <span
              v-for="transport in transportUsage"
              :key="transport.protocol"
              class="font-mono text-base-content/60 mr-1.5"
            >
              {{ transport.protocol }}×{{ transport.count }}
            </span>
            <span v-if="transportUsage.length === 0">–</span>
          </span>
          <span class="ml-auto">
            {{ t("connections.counterNote") }}
          </span>
        </div>
      </template>
    </Panel>

    <!-- Routing table -->
    <Panel
      :title="t('connections.routingTable')"
      :subtitle="t('connections.routingSubtitle')"
      flush
      class="mt-3"
    >
      <EmptyState
        v-if="routes.length === 0"
        compact
        :title="t('connections.noRoutes')"
        :description="t('connections.noRoutesDesc')"
      />
      <div v-else class="overflow-x-auto">
        <table class="table table-sm">
          <thead>
            <tr>
              <th>{{ t("connections.colTarget") }}</th>
              <th>{{ t("connections.colNextHop") }}</th>
              <th class="text-center">{{ t("connections.colHops") }}</th>
              <th class="text-right">{{ t("connections.colLearned") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in routes" :key="`${r.targetPeerId}-${r.nextHop}`">
              <td class="font-mono text-[11.5px] text-base-content">{{ r.targetPeerId }}</td>
              <td class="font-mono text-[11.5px]">{{ r.nextHop }}</td>
              <td class="text-center">
                <Pill
                  :tone="r.hops <= 1 ? 'ok' : r.hops <= 3 ? 'info' : r.hops <= 5 ? 'warn' : 'crit'"
                  mono
                >
                  {{ r.hops }}
                </Pill>
              </td>
              <td
                class="font-mono tabular-nums text-xs text-right text-base-content/40"
                :title="r.timestamp ? formatClock(r.timestamp) : ''"
              >
                {{ formatRelative(r.timestamp) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  </div>
</template>
