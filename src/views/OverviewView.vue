<script setup lang="ts">
/**
 * Overview — the landing page.
 *
 * Answers "is the mesh healthy right now?" in one screen: KPI row, throughput
 * and latency timelines, then a per-peer health table. All values come from the
 * shared store, so nothing here fetches.
 */
import { computed } from "vue";
import { useRouter } from "vue-router";
import PageHeader from "../components/layout/PageHeader.vue";
import Panel from "../components/ui/Panel.vue";
import Metric from "../components/ui/Metric.vue";
import Meter from "../components/ui/Meter.vue";
import Sparkline from "../components/ui/Sparkline.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import Pill from "../components/ui/Pill.vue";
import TimeSeriesChart, { type Series } from "../components/charts/TimeSeriesChart.vue";
import {
  averageLatency,
  averageLoss,
  connections,
  directCount,
  nodeHistoryRef,
  peerHistoryRef,
  relayedCount,
  remotePeers,
  statusRef,
  totalBandwidth,
} from "../stores/status";
import {
  formatBandwidth,
  formatLatency,
  formatPercent,
  healthTone,
  latencyTone,
  lossTone,
  toneTextClass,
} from "../lib/format";
import { seriesColor } from "../lib/palette";
import { t } from "../lib/i18n";

const router = useRouter();

const history = computed(() => nodeHistoryRef.value);

const bandwidthSeries = computed<Series[]>(() => [
  {
    key: "bandwidth",
    label: "Total",
    color: seriesColor(0),
    data: history.value.bandwidth,
  },
]);

const latencySeries = computed<Series[]>(() => [
  {
    key: "latency",
    label: "Average",
    color: seriesColor(1),
    data: history.value.latency,
  },
]);

/** Per-peer bandwidth series, capped so the chart stays legible. */
const peerSeries = computed<Series[]>(() => {
  const peers = remotePeers.value;
  const hist = peerHistoryRef.value;
  return peers.slice(0, 6).map((peer, i) => ({
    key: peer.id,
    label: peer.shortId,
    color: seriesColor(i),
    data: hist[peer.id]?.bandwidth ?? [],
  }));
});

const peerRows = computed(() =>
  remotePeers.value
    .map((peer) => {
      const hist = peerHistoryRef.value[peer.id];
      const bw = peer.connections.reduce((s, c) => s + c.bandwidthMbps, 0);
      const latencies = peer.connections
        .map((c) => c.latency)
        .filter((v): v is number => typeof v === "number");
      const latency = latencies.length
        ? latencies.reduce((a, b) => a + b, 0) / latencies.length
        : null;
      const loss = peer.connections.length
        ? peer.connections.reduce((s, c) => s + c.packetLossPct, 0) / peer.connections.length
        : 0;
      const relay = Math.max(...peer.connections.map((c) => c.relay), 0);

      return {
        peer,
        bw,
        latency,
        loss,
        relay,
        health: peer.health,
        bandwidthHistory: hist?.bandwidth ?? [],
        latencyHistory: hist?.latency ?? [],
      };
    })
    .sort((a, b) => b.health - a.health),
);

const hasAnyPeer = computed(() => peerRows.value.length > 0);

function openPeer(peerId: string): void {
  router.push(`/chat/${encodeURIComponent(peerId)}`);
}
</script>

<template>
  <div>
    <PageHeader :title="t('overview.title')" :description="t('overview.description')" />

    <!-- KPI row -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-3">
      <Metric
        :label="t('overview.throughput')"
        :value="formatBandwidth(totalBandwidth).split(' ')[0]"
        :unit="formatBandwidth(totalBandwidth).split(' ')[1]"
        tone="accent"
        :hint="`${connections.length} ${t('overview.activeLinks')}`"
        :history="history.bandwidth"
      />
      <Metric
        :label="t('overview.avgLatency')"
        :value="averageLatency === null ? '–' : averageLatency.toFixed(averageLatency < 10 ? 1 : 0)"
        unit="ms"
        :tone="latencyTone(averageLatency)"
        :hint="averageLatency === null ? t('overview.noSamples') : t('overview.acrossAllLinks')"
        :history="history.latency"
      />
      <Metric
        :label="t('overview.packetLoss')"
        :value="averageLoss === null ? '–' : averageLoss.toFixed(1)"
        unit="%"
        :tone="lossTone(averageLoss)"
        :hint="averageLoss === 0 ? t('overview.cleanLink') : t('overview.avgAcrossLinks')"
        :history="history.loss"
      />
      <Metric
        :label="t('overview.reachablePeers')"
        :value="String(remotePeers.length)"
        :tone="remotePeers.length > 0 ? 'ok' : 'idle'"
        :hint="`${directCount} / ${relayedCount} ${t('overview.directRelayed')}`"
      />
    </div>

    <!-- Charts -->
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-2.5 mb-3">
      <Panel :title="t('overview.throughput')" :subtitle="t('overview.throughputSubtitle')">
        <template #actions>
          <span class="badge badge-primary badge-sm font-mono">
            {{ formatBandwidth(totalBandwidth) }}
          </span>
        </template>
        <TimeSeriesChart
          :series="bandwidthSeries"
          :height="170"
          :format="(v) => (v < 1 ? v.toFixed(2) : v.toFixed(0))"
          unit="Mbps"
        />
      </Panel>

      <Panel :title="t('overview.avgLatency')" :subtitle="t('overview.latencySubtitle')">
        <template #actions>
          <span
            class="badge badge-sm font-mono"
            :class="`pill-${latencyTone(averageLatency) === 'idle' ? 'idle' : latencyTone(averageLatency)}`"
          >
            {{ formatLatency(averageLatency) }}
          </span>
        </template>
        <TimeSeriesChart
          :series="latencySeries"
          :height="170"
          :format="(v) => v.toFixed(0)"
          unit="ms"
        />
      </Panel>
    </div>

    <!-- Peer health table -->
    <Panel :title="t('overview.peerHealth')" :subtitle="t('overview.peerHealthSubtitle')" flush>
      <EmptyState
        v-if="!hasAnyPeer"
        :title="t('overview.noPeers')"
        :description="t('overview.noPeersDesc')"
      >
        <template #icon>
          <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v4M12 16h.01" />
        </template>
      </EmptyState>

      <div v-else class="overflow-x-auto">
        <table class="table table-sm">
          <thead>
            <tr>
              <th>{{ t("overview.colPeer") }}</th>
              <th class="text-right">{{ t("overview.colHealth") }}</th>
              <th class="text-right">{{ t("overview.colLatency") }}</th>
              <th class="text-right">{{ t("overview.colLoss") }}</th>
              <th class="text-right">{{ t("overview.colBandwidth") }}</th>
              <th class="text-center">{{ t("overview.colRelay") }}</th>
              <th>{{ t("overview.colTrend") }}</th>
              <th class="text-right">{{ t("overview.colLinks") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in peerRows"
              :key="row.peer.id"
              class="cursor-pointer"
              @click="openPeer(row.peer.id)"
            >
              <td>
                <div class="flex items-center gap-2 min-w-0">
                  <span
                    class="size-1.5 rounded-full shrink-0"
                    :class="[
                      healthTone(row.health) === 'ok' ? 'bg-success' : '',
                      healthTone(row.health) === 'info' ? 'bg-info' : '',
                      healthTone(row.health) === 'warn' ? 'bg-warning' : '',
                      healthTone(row.health) === 'crit' ? 'bg-error' : '',
                    ]"
                  />
                  <span
                    class="font-mono text-[12px] text-base-content truncate"
                    :title="row.peer.id"
                  >
                    {{ row.peer.id }}
                  </span>
                  <span class="text-[10px] text-base-content/40 shrink-0"
                    >v{{ row.peer.version }}</span
                  >
                </div>
              </td>
              <td class="text-right">
                <div class="flex items-center justify-end gap-2">
                  <div class="w-14 hidden sm:block">
                    <Meter :value="row.health" :tone="healthTone(row.health)" />
                  </div>
                  <span
                    class="font-mono tabular-nums text-xs text-right"
                    :class="
                      healthTone(row.health) === 'ok'
                        ? 'text-success'
                        : healthTone(row.health) === 'crit'
                          ? 'text-error'
                          : 'text-base-content/80'
                    "
                  >
                    {{ row.health }}
                  </span>
                </div>
              </td>
              <td
                class="font-mono tabular-nums text-xs text-right"
                :class="toneTextClass(latencyTone(row.latency))"
              >
                {{ formatLatency(row.latency) }}
              </td>
              <td
                class="font-mono tabular-nums text-xs text-right"
                :class="toneTextClass(lossTone(row.loss))"
              >
                {{ formatPercent(row.loss) }}
              </td>
              <td class="font-mono tabular-nums text-xs text-right text-base-content/80">
                {{ formatBandwidth(row.bw) }}
              </td>
              <td class="text-center">
                <Pill :tone="row.relay <= 1 ? 'ok' : row.relay <= 2 ? 'info' : 'warn'" mono>
                  {{ row.relay <= 1 ? t("common.direct") : `${row.relay}h` }}
                </Pill>
              </td>
              <td>
                <Sparkline
                  :data="row.latencyHistory"
                  :tone="latencyTone(row.latency)"
                  :width="64"
                  :height="16"
                />
              </td>
              <td class="font-mono tabular-nums text-xs text-right text-base-content/40">
                {{ row.peer.connections.length }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>

    <!-- Per-peer throughput, hidden when there is nothing to compare -->
    <Panel
      v-if="peerSeries.length > 1"
      :title="t('overview.throughputByPeer')"
      :subtitle="t('overview.throughputByPeerSubtitle')"
      class="mt-3"
    >
      <TimeSeriesChart
        :series="peerSeries"
        :height="180"
        :format="(v) => (v < 1 ? v.toFixed(1) : v.toFixed(0))"
        unit="Mbps"
      />
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
        <span
          v-for="s in peerSeries"
          :key="s.key"
          class="flex items-center gap-1.5 text-[10px] text-base-content/60"
        >
          <span class="w-2 h-2 rounded-sm shrink-0" :style="{ background: s.color }" />
          <span class="font-mono">{{ s.label }}</span>
        </span>
      </div>
    </Panel>
  </div>
</template>
