<script setup lang="ts">
/**
 * Topology — how the mesh is wired, and what the network sees.
 *
 * Surfaces data the previous UI declared in its types but never rendered:
 * STUN bindings (public/NAT address per listener), the `known_peers` candidate
 * pool, and the local listen endpoints.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import PageHeader from "../components/layout/PageHeader.vue";
import Panel from "../components/ui/Panel.vue";
import Pill from "../components/ui/Pill.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import PeerDetail from "../components/topology/PeerDetail.vue";
import TopologyMap from "../components/charts/TopologyMap.vue";
import { apiBase, statusRef } from "../stores/status";
import { formatLatency, formatPercent, formatRelative, shortenId } from "../lib/format";
import { t } from "../lib/i18n";

/** Terminal-style copy helper, reused by every address row. */
const copiedKey = ref<string | null>(null);

async function copyValue(value: string, key: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const el = document.createElement("textarea");
    el.value = value;
    el.style.position = "fixed";
    el.style.left = "-9999px";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
  }
  copiedKey.value = key;
  window.setTimeout(() => {
    if (copiedKey.value === key) copiedKey.value = null;
  }, 1400);
}

const snapshot = computed(() => statusRef.value);

const stunBindings = computed(() => snapshot.value?.stun ?? []);
const listeners = computed(() => snapshot.value?.listeners ?? []);

/**
 * Group known peers by protocol so a 90-entry candidate list stays readable.
 */
const knownPeersByProtocol = computed(() => {
  const groups = new Map<string, { raw: string; host: string; port: number | null }[]>();
  for (const endpoint of snapshot.value?.knownPeers ?? []) {
    const list = groups.get(endpoint.protocol) ?? [];
    list.push({ raw: endpoint.raw, host: endpoint.host, port: endpoint.port });
    groups.set(endpoint.protocol, list);
  }
  return [...groups.entries()]
    .map(([protocol, endpoints]) => ({ protocol, endpoints }))
    .sort((a, b) => b.endpoints.length - a.endpoints.length);
});

const knownPeerCount = computed(() => snapshot.value?.knownPeers.length ?? 0);

const selectedPeerId = ref<string | null>(null);

/**
 * Whether the viewport can show the detail inline.
 *
 * On a narrow screen the detail column sits below the map and the candidate
 * pool, so a tap on a node gave no visible feedback — the operator had to
 * scroll to find it. There, the detail opens in a drawer instead.
 */
const wide = ref(false);

let media: MediaQueryList | null = null;

function onViewport(event: MediaQueryListEvent | MediaQueryList): void {
  wide.value = event.matches;
}

onMounted(() => {
  media = window.matchMedia("(min-width: 1280px)");
  onViewport(media);
  media.addEventListener("change", onViewport);
});

onBeforeUnmount(() => {
  media?.removeEventListener("change", onViewport);
  media = null;
});

/** Selecting a node on a narrow screen opens the drawer immediately. */
function selectPeer(peerId: string): void {
  selectedPeerId.value = peerId;
}

const selectedPeer = computed(() => {
  if (!selectedPeerId.value) return null;
  return snapshot.value?.peers.find((p) => p.id === selectedPeerId.value) ?? null;
});

/** Protocols present across the mesh, for the transport summary. */
const protocolSummary = computed(() => {
  const counts = new Map<string, number>();
  for (const peer of snapshot.value?.peers ?? []) {
    for (const addr of peer.addresses) {
      counts.set(addr.protocol, (counts.get(addr.protocol) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([protocol, count]) => ({ protocol, count }))
    .sort((a, b) => b.count - a.count);
});

function protocolTone(protocol: string): "ok" | "info" | "warn" | "idle" {
  switch (protocol) {
    case "quic":
      return "warn";
    case "ws":
    case "wss":
      return "ok";
    case "tcp":
      return "info";
    default:
      return "idle";
  }
}
</script>

<template>
  <div>
    <PageHeader :title="t('topology.title')" :description="t('topology.description')" />

    <div class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_20rem] gap-2.5">
      <!-- Map fills the wide column; the side cards stack in the narrow one. -->
      <Panel
        :title="t('topology.mesh')"
        :subtitle="t('topology.meshSubtitle')"
        flush
        class="min-h-[26rem] xl:min-h-[27rem]"
      >
        <template #actions>
          <span class="badge badge-ghost badge-sm font-mono">
            {{ snapshot?.peers.length ?? 0 }} {{ t("topology.nodes") }}
          </span>
        </template>
        <div class="h-[26rem] xl:h-[27rem]">
          <TopologyMap
            :snapshot="snapshot"
            :selected-id="selectedPeerId"
            @select="selectPeer($event)"
          />
        </div>
      </Panel>

      <!-- Right column: identity / selected peer, then NAT underneath. -->
      <div class="flex flex-col gap-2.5 min-h-0">
        <Panel
          :title="selectedPeer && wide ? t('topology.selectedPeer') : t('topology.localIdentity')"
          :subtitle="selectedPeer && wide ? selectedPeer.id : t('topology.localIdentitySubtitle')"
          scroll
          class="flex-1 min-h-0"
        >
          <template v-if="selectedPeer && wide" #actions>
            <button class="btn btn-xs btn-ghost" @click="selectedPeerId = null">
              {{ t("common.clear") }}
            </button>
          </template>

          <PeerDetail
            v-if="selectedPeer && wide"
            :peer="selectedPeer"
            :copied-key="copiedKey"
            @copy="copyValue"
          />

          <!-- Default: local identity -->
          <div v-else class="space-y-3">
            <div>
              <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
                {{ t("topology.peerId") }}
              </p>
              <button
                class="w-full text-left font-mono text-[12px] text-base-content px-2 py-1.5 rounded-field bg-base-200 hover:bg-base-300 transition-colors break-all"
                @click="copyValue(snapshot?.peerId ?? '', 'self-id')"
              >
                {{ snapshot?.peerId ?? "—" }}
              </button>
            </div>

            <div>
              <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
                {{ t("topology.listenEndpoints") }}
              </p>
              <div class="space-y-0.5">
                <div
                  v-for="l in listeners"
                  :key="l.raw"
                  class="flex items-center gap-1.5 px-1.5 py-1 rounded bg-base-200"
                >
                  <Pill :tone="protocolTone(l.protocol)" mono>{{ l.protocol }}</Pill>
                  <span class="font-mono text-[11px] text-base-content/80 truncate flex-1">
                    {{ l.host }}:{{ l.port ?? "?" }}
                  </span>
                  <Pill v-if="l.isWildcard" tone="idle">all</Pill>
                </div>
                <p v-if="listeners.length === 0" class="text-[11px] text-base-content/40">
                  {{ t("topology.noListeners") }}
                </p>
              </div>
            </div>

            <div>
              <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-2">
                {{ t("topology.transports") }}
              </p>
              <div class="flex flex-wrap gap-1">
                <Pill
                  v-for="transport in protocolSummary"
                  :key="transport.protocol"
                  :tone="protocolTone(transport.protocol)"
                  mono
                >
                  {{ transport.protocol }} · {{ transport.count }}
                </Pill>
                <span v-if="protocolSummary.length === 0" class="text-[11px] text-base-content/40">
                  {{ t("topology.noneAdvertised") }}
                </span>
              </div>
            </div>
          </div>
        </Panel>

        <!-- NAT / STUN: narrow enough to sit under the identity card. -->
        <Panel
          :title="t('topology.natDiscovery')"
          :subtitle="t('topology.natSubtitle')"
          flush
          class="shrink-0"
        >
          <EmptyState
            v-if="stunBindings.length === 0"
            compact
            :title="t('topology.noStun')"
            :description="t('topology.noStunDesc')"
          />
          <div v-else class="p-2 space-y-1.5">
            <div
              v-for="b in stunBindings"
              :key="b.listener"
              class="rounded-field bg-base-200 px-2 py-1.5 space-y-1"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono text-[10px] text-base-content/50 truncate">
                  {{ b.listener }}
                </span>
                <Pill :tone="b.supportsRfc5780 ? 'ok' : 'idle'" class="shrink-0">
                  {{ b.supportsRfc5780 ? "5780" : "basic" }}
                </Pill>
              </div>
              <button
                class="w-full text-left font-mono text-[11.5px] text-primary hover:underline truncate"
                :title="`server: ${b.server}`"
                @click="copyValue(b.publicAddress, `stun-${b.listener}`)"
              >
                {{ b.publicAddress }}
              </button>
              <div class="flex items-center justify-between text-[10px]">
                <span
                  class="font-mono"
                  :class="
                    b.rttMs < 100 ? 'text-success' : b.rttMs < 300 ? 'text-warning' : 'text-error'
                  "
                >
                  rtt {{ b.rttMs }}ms
                </span>
                <span class="text-base-content/40">{{ formatRelative(b.updatedAt) }}</span>
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </div>

    <!-- Candidate pool: full width, grouped by transport -->
    <div class="mt-2.5">
      <Panel :title="t('topology.candidatePool')" :subtitle="t('topology.candidateSubtitle')" flush>
        <template #actions>
          <span class="badge badge-ghost badge-sm font-mono">{{ knownPeerCount }}</span>
        </template>

        <EmptyState
          v-if="knownPeersByProtocol.length === 0"
          compact
          :title="t('topology.noCandidates')"
          :description="t('topology.noCandidatesDesc')"
        />
        <div v-else class="p-2 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 items-start">
          <div
            v-for="group in knownPeersByProtocol"
            :key="group.protocol"
            class="rounded-field border border-base-300/60 overflow-hidden"
          >
            <div class="flex items-center justify-between px-2 py-1 bg-base-100/60">
              <div class="flex items-center gap-1.5">
                <Pill :tone="protocolTone(group.protocol)" mono>
                  {{ group.protocol }}
                </Pill>
                <span
                  class="font-mono tabular-nums text-xs text-right text-[10px] text-base-content/40"
                >
                  {{ group.endpoints.length }}
                </span>
              </div>
            </div>
            <div class="p-1 grid grid-cols-1 gap-x-2 lg:max-h-40 lg:overflow-y-auto">
              <button
                v-for="ep in group.endpoints"
                :key="ep.raw"
                class="flex items-center gap-1 px-1.5 py-0.5 rounded text-left hover:bg-base-300 transition-colors group min-w-0"
                @click="copyValue(ep.raw, ep.raw)"
              >
                <span class="font-mono text-[10.5px] text-base-content/60 truncate flex-1">
                  {{ ep.host }}:{{ ep.port ?? "?" }}
                </span>
                <span v-if="copiedKey === ep.raw" class="text-[9px] text-success shrink-0">
                  ✓
                </span>
              </button>
            </div>
          </div>
        </div>
      </Panel>
    </div>

    <!-- Narrow screens: the selected peer opens as a drawer, because the detail
         column sits below the candidate pool and a tap gave no visible feedback.
         This is the same component, not a second implementation. -->
    <dialog
      v-if="!wide"
      class="modal modal-bottom"
      :class="{ 'modal-open': selectedPeer !== null }"
    >
      <div class="modal-box max-h-[85vh] bg-base-100 border-t border-base-300">
        <div class="flex items-start justify-between gap-3 mb-3">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold font-mono truncate">
              {{ selectedPeer?.id ?? "" }}
            </h3>
            <p class="text-[10.5px] text-base-content/40">
              {{ selectedPeer?.connections.length ?? 0 }} link{{
                selectedPeer?.connections.length === 1 ? "" : "s"
              }}
            </p>
          </div>
          <button
            class="btn btn-sm btn-square btn-ghost shrink-0"
            aria-label="Close"
            @click="selectedPeerId = null"
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <PeerDetail
          v-if="selectedPeer"
          :peer="selectedPeer"
          :copied-key="copiedKey"
          @copy="copyValue"
        />
      </div>
      <form method="dialog" class="modal-backdrop">
        <button @click="selectedPeerId = null">close</button>
      </form>
    </dialog>

    <!-- Empty-state hint when the backend is unreachable -->
    <p v-if="!snapshot" class="text-[11.5px] text-base-content/40 text-center mt-4 font-mono">
      waiting for {{ apiBase }}/status …
    </p>
  </div>
</template>
