<script setup lang="ts">
/**
 * Port forwarding.
 *
 * Three related views, kept in one card bg-base-100 border border-base-300 because they are one workflow:
 *   1. what this node is listening on
 *   2. what peers advertise, with a one-click "pull to local"
 *   3. the persisted mapping rules
 *
 * All rules live on the backend (`/api/port_mappings`); this card bg-base-100 border border-base-300 never keeps
 * a local copy as truth, it reloads after every mutation.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import Panel from "../ui/Panel.vue";
import Pill from "../ui/Pill.vue";
import EmptyState from "../ui/EmptyState.vue";
import { getJson, patchJson, postJson, deleteJson } from "../../lib/api";
import { normalizeListeningPort, normalizePortMappingRule } from "../../lib/normalize";
import type {
  RawPortMappingRule,
  RawPortMappings,
  RawPortScanLocal,
  RawPortScanPeers,
} from "../../types/api";
import type { ListeningPort, PortMappingRule } from "../../types/model";
import { formatRelative } from "../../lib/format";
import { parseTs } from "../../lib/time";
import { t } from "../../lib/i18n";
import { apiBase, statusRef } from "../../stores/status";

/* -------------------------------------------------------------------- state --- */

const localPorts = ref<ListeningPort[]>([]);
const peerPorts = ref<{ peerId: string; lastUpdated: number | null; ports: ListeningPort[] }[]>([]);
const mappings = ref<PortMappingRule[]>([]);

const loadingLocal = ref(false);
const loadingPeers = ref(false);
const loadingMappings = ref(false);
const refreshing = ref(false);

const errorText = ref<string | null>(null);
const noticeText = ref<string | null>(null);

/** Client-side filter, because a scan can return hundreds of ports. */
const localFilter = ref("");
const peerFilter = ref("");
const showLoopback = ref(false);

const LOOPBACK_BINDS = new Set(["127.0.0.1", "::1", "localhost"]);

function matchesFilter(port: ListeningPort, filter: string): boolean {
  if (!showLoopback.value && LOOPBACK_BINDS.has(port.bindAddr)) return false;
  if (!filter.trim()) return true;
  const needle = filter.trim().toLowerCase();
  return (
    String(port.port).includes(needle) ||
    (port.processName ?? "").toLowerCase().includes(needle) ||
    port.protocol.toLowerCase().includes(needle)
  );
}

const filteredLocal = computed(() =>
  localPorts.value.filter((p) => matchesFilter(p, localFilter.value)),
);

const filteredPeers = computed(() =>
  peerPorts.value
    .map((group) => ({
      ...group,
      ports: group.ports.filter((p) => matchesFilter(p, peerFilter.value)),
    }))
    .filter((group) => group.ports.length > 0),
);

const activeMappingCount = computed(() => mappings.value.filter((m) => m.enabled).length);

/* --------------------------------------------------------------------- load --- */

async function loadLocal(): Promise<void> {
  loadingLocal.value = true;
  try {
    const data = await getJson<RawPortScanLocal>("/port_scan/local");
    localPorts.value = (data.ports ?? [])
      .map(normalizeListeningPort)
      .filter((p): p is ListeningPort => p !== null)
      .sort((a, b) => a.port - b.port);
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Local scan failed";
    localPorts.value = [];
  } finally {
    loadingLocal.value = false;
  }
}

async function loadPeers(): Promise<void> {
  loadingPeers.value = true;
  try {
    const data = await getJson<RawPortScanPeers>("/port_scan/peers");
    const groups = Object.entries(data.peers ?? {}).map(([peerId, entry]) => ({
      peerId,
      lastUpdated: parseTs(entry.last_updated),
      ports: (entry.ports ?? [])
        .map(normalizeListeningPort)
        .filter((p): p is ListeningPort => p !== null)
        .sort((a, b) => a.port - b.port),
    }));
    groups.sort((a, b) => a.peerId.localeCompare(b.peerId));
    peerPorts.value = groups;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Peer scan failed";
    peerPorts.value = [];
  } finally {
    loadingPeers.value = false;
  }
}

async function loadMappings(): Promise<void> {
  loadingMappings.value = true;
  try {
    const data = await getJson<RawPortMappings>("/port_mappings");
    mappings.value = (data.mappings ?? []).map(normalizePortMappingRule);
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Could not load mappings";
    mappings.value = [];
  } finally {
    loadingMappings.value = false;
  }
}

async function refreshAll(): Promise<void> {
  refreshing.value = true;
  errorText.value = null;
  noticeText.value = null;
  try {
    await postJson<unknown>("/port_scan/refresh", {});
    await Promise.all([loadLocal(), loadPeers(), loadMappings()]);
    noticeText.value = "Scan complete and broadcast to peers";
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Refresh failed";
  } finally {
    refreshing.value = false;
  }
}

onMounted(() => {
  void loadLocal();
  void loadPeers();
  void loadMappings();
});

/* ------------------------------------------------------------------ polling --- */

/**
 * Peer scans are produced by the nodes themselves, so they go stale. Poll
 * slowly while the tab is visible rather than making the operator refresh.
 */
let timer: number | null = null;

function startPolling(): void {
  stopPolling();
  timer = window.setInterval(() => {
    if (document.hidden) return;
    void loadPeers();
  }, 15_000);
}

function stopPolling(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

onMounted(startPolling);
onBeforeUnmount(stopPolling);

/* --------------------------------------------------------------- pull dialog --- */

interface PullDraft {
  peerId: string;
  protocol: string;
  remoteHost: string;
  remotePort: number;
  localHost: string;
  localPort: string;
  note: string;
}

const pullOpen = ref(false);
const pullDraft = reactive<PullDraft>({
  peerId: "",
  protocol: "tcp",
  remoteHost: "127.0.0.1",
  remotePort: 0,
  localHost: "127.0.0.1",
  localPort: "",
  note: "",
});
const submitting = ref(false);

function openPull(peerId: string, port: ListeningPort): void {
  pullDraft.peerId = peerId;
  pullDraft.protocol = port.protocol;
  pullDraft.remoteHost = port.bindAddr;
  pullDraft.remotePort = port.port;
  // Suggest the same port locally unless it is privileged.
  pullDraft.localPort = port.port < 1024 ? String(port.port + 10000) : String(port.port);
  pullDraft.localHost = "127.0.0.1";
  pullDraft.note = port.processName ?? "";
  errorText.value = null;
  pullOpen.value = true;
}

async function submitPull(): Promise<void> {
  const localPort = Number.parseInt(pullDraft.localPort, 10);
  if (!Number.isFinite(localPort) || localPort <= 0 || localPort > 65535) {
    errorText.value = t("node.invalidLocalPort");
    return;
  }

  submitting.value = true;
  errorText.value = null;
  try {
    await postJson<unknown>("/port_mappings", {
      peer_id: pullDraft.peerId,
      remote_protocol: pullDraft.protocol,
      remote_host: pullDraft.remoteHost,
      remote_port: pullDraft.remotePort,
      local_host: pullDraft.localHost,
      local_port: localPort,
      note: pullDraft.note || null,
    });
    pullOpen.value = false;
    noticeText.value = `Mapping created: localhost:${localPort} → ${pullDraft.peerId}:${pullDraft.remotePort}`;
    await loadMappings();
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Could not create mapping";
  } finally {
    submitting.value = false;
  }
}

/* ------------------------------------------------------------------ mutations --- */

async function toggleMapping(rule: PortMappingRule): Promise<void> {
  errorText.value = null;
  try {
    await patchJson<unknown>(`/port_mappings/${encodeURIComponent(rule.id)}`, {
      enabled: !rule.enabled,
    });
    await loadMappings();
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Could not update mapping";
  }
}

const deletingId = ref<string | null>(null);

async function removeMapping(rule: PortMappingRule): Promise<void> {
  deletingId.value = rule.id;
  errorText.value = null;
  try {
    await deleteJson<unknown>(`/port_mappings/${encodeURIComponent(rule.id)}`);
    noticeText.value = "Mapping removed";
    await loadMappings();
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : "Could not remove mapping";
  } finally {
    deletingId.value = null;
  }
}

function peerLabel(peerId: string): string {
  return statusRef.value?.peers.find((p) => p.id === peerId)?.shortId ?? peerId;
}

/** Copy a `host:port` pair, the most common action on this page. */
const copiedKey = ref<string | null>(null);

async function copyAddress(host: string, port: number, key: string): Promise<void> {
  const text = `${host}:${port}`;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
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
  }, 1200);
}
</script>

<template>
  <div class="space-y-2.5">
    <!-- toolbar -->
    <div class="flex flex-wrap items-center gap-2">
      <button class="btn btn-sm btn-primary" :disabled="refreshing" @click="refreshAll">
        <span v-if="refreshing" class="loading loading-spinner loading-xs" />
        <span v-else>{{ t("node.rescan") }}</span>
      </button>

      <label
        class="flex items-center gap-1.5 text-[11px] text-base-content/60 cursor-pointer select-none"
      >
        <input v-model="showLoopback" type="checkbox" class="checkbox checkbox-xs" />
        {{ t("node.showLoopback") }}
      </label>

      <div class="ml-auto flex items-center gap-1.5">
        <Pill tone="idle" mono>{{ localPorts.length }} {{ t("node.local") }}</Pill>
        <Pill tone="idle" mono>{{ peerPorts.length }} {{ t("node.nodes") }}</Pill>
        <Pill tone="ok" mono>{{ activeMappingCount }} {{ t("node.active") }}</Pill>
      </div>
    </div>

    <div
      v-if="errorText"
      class="card bg-base-100 border border-base-300 px-3 py-2 border-error/40 bg-error/10"
    >
      <p class="text-[11.5px] text-error">{{ errorText }}</p>
    </div>
    <div
      v-if="noticeText"
      class="card bg-base-100 border border-base-300 px-3 py-2 border-success/40 bg-success/10"
    >
      <p class="text-[11.5px] text-success">{{ noticeText }}</p>
    </div>

    <div class="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
      <!-- local listening -->
      <Panel :title="t('node.thisNode')" :subtitle="t('node.thisNodeSubtitle')" flush>
        <template #actions>
          <input
            v-model="localFilter"
            class="input input-bordered input-sm font-mono h-6 text-[10px] w-24"
            :placeholder="t('common.filter')"
          />
          <button class="btn btn-xs btn-ghost" :disabled="loadingLocal" @click="loadLocal">
            {{ t("common.reload") }}
          </button>
        </template>

        <div
          v-if="loadingLocal && localPorts.length === 0"
          class="p-4 text-[11px] text-base-content/40"
        >
          {{ t("node.scanning") }}
        </div>
        <EmptyState
          v-else-if="filteredLocal.length === 0"
          compact
          :title="localPorts.length === 0 ? t('node.nothingListening') : t('node.noMatches')"
          :description="
            localPorts.length === 0 ? t('node.nothingListeningDesc') : t('node.noMatchesDesc')
          "
        />
        <div v-else class="lg:max-h-80 lg:overflow-y-auto">
          <table class="table table-sm table-fixed w-full">
            <colgroup>
              <col class="w-16" />
              <col class="w-16" />
              <col class="w-28" />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>{{ t("node.colPort") }}</th>
                <th>{{ t("node.colProto") }}</th>
                <th>{{ t("node.colBind") }}</th>
                <th>{{ t("node.colProcess") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in filteredLocal" :key="`${p.protocol}-${p.bindAddr}-${p.port}`">
                <td>
                  <button
                    class="font-mono text-[12px] text-base-content hover:text-primary"
                    @click="copyAddress(p.bindAddr, p.port, `l-${p.port}-${p.bindAddr}`)"
                  >
                    {{ p.port }}
                  </button>
                </td>
                <td>
                  <Pill :tone="p.protocol === 'tcp' ? 'info' : 'warn'" mono>{{ p.protocol }}</Pill>
                </td>
                <td class="font-mono text-[11px] text-base-content/60">{{ p.bindAddr }}</td>
                <td
                  class="text-[11px] text-base-content/60 truncate max-w-32"
                  :title="p.processName ?? ''"
                >
                  {{ p.processName ?? "–" }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <!-- peer listening -->
      <Panel :title="t('node.peerServices')" :subtitle="t('node.peerServicesSubtitle')" flush>
        <template #actions>
          <input
            v-model="peerFilter"
            class="input input-bordered input-sm font-mono h-6 text-[10px] w-24"
            :placeholder="t('common.filter')"
          />
          <button class="btn btn-xs btn-ghost" :disabled="loadingPeers" @click="loadPeers">
            {{ t("common.reload") }}
          </button>
        </template>

        <div
          v-if="loadingPeers && peerPorts.length === 0"
          class="p-4 text-[11px] text-base-content/40"
        >
          loading…
        </div>
        <EmptyState
          v-else-if="filteredPeers.length === 0"
          compact
          :title="peerPorts.length === 0 ? 'No peer scans yet' : 'No matches'"
          :description="
            peerPorts.length === 0
              ? 'Peers publish their port list after their own scan completes.'
              : 'Adjust the filter or include loopback-only binds.'
          "
        />
        <div v-else class="p-1.5 space-y-2 lg:max-h-80 lg:overflow-y-auto">
          <section
            v-for="group in filteredPeers"
            :key="group.peerId"
            class="rounded-field border border-base-300/60 overflow-hidden"
          >
            <header class="flex items-center justify-between px-2 py-1 bg-base-100">
              <span
                class="font-mono text-[11px] text-base-content/80 truncate"
                :title="group.peerId"
              >
                {{ peerLabel(group.peerId) }}
              </span>
              <span class="text-[10px] text-base-content/40 shrink-0">
                {{ formatRelative(group.lastUpdated) }} · {{ group.ports.length }}
              </span>
            </header>
            <table class="table table-sm table-fixed w-full">
              <colgroup>
                <col class="w-14" />
                <col class="w-14" />
                <col />
                <col class="w-16" />
              </colgroup>
              <tbody>
                <tr v-for="p in group.ports" :key="`${p.protocol}-${p.bindAddr}-${p.port}`">
                  <td class="w-16">
                    <span class="font-mono text-[12px] text-base-content">{{ p.port }}</span>
                  </td>
                  <td class="w-14">
                    <Pill :tone="p.protocol === 'tcp' ? 'info' : 'warn'" mono>{{
                      p.protocol
                    }}</Pill>
                  </td>
                  <td class="text-[10.5px] text-base-content/40 truncate">
                    {{ p.processName ?? "–" }}
                  </td>
                  <td class="text-right w-20">
                    <button class="btn btn-xs btn-primary" @click="openPull(group.peerId, p)">
                      {{ t("node.pull") }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </Panel>
    </div>

    <!-- mapping rules -->
    <Panel :title="t('node.mappingRules')" :subtitle="t('node.mappingSubtitle')" flush>
      <template #actions>
        <button class="btn btn-xs btn-ghost" :disabled="loadingMappings" @click="loadMappings">
          reload
        </button>
      </template>

      <div
        v-if="loadingMappings && mappings.length === 0"
        class="p-4 text-[11px] text-base-content/40"
      >
        loading…
      </div>
      <EmptyState
        v-else-if="mappings.length === 0"
        compact
        :title="t('node.noMappings')"
        :description="t('node.noMappingsDesc')"
      />
      <div v-else class="overflow-x-auto">
        <table class="table table-sm table-fixed w-full">
          <colgroup>
            <col class="w-20" />
            <col class="w-32" />
            <col class="w-56" />
            <col class="w-40" />
            <col />
            <col class="w-24" />
            <col class="w-32" />
          </colgroup>
          <thead>
            <tr>
              <th>{{ t("node.colState") }}</th>
              <th>{{ t("node.colPeer") }}</th>
              <th>{{ t("node.colRemote") }}</th>
              <th>{{ t("node.colLocal") }}</th>
              <th>{{ t("node.colNote") }}</th>
              <th class="text-right">{{ t("node.colCreated") }}</th>
              <th class="text-right">{{ t("node.colActions") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rule in mappings" :key="rule.id">
              <td>
                <Pill :tone="rule.enabled ? 'ok' : 'idle'" dot>
                  {{ rule.enabled ? t("common.active") : t("common.paused") }}
                </Pill>
              </td>
              <td>
                <span class="font-mono text-[11px] text-base-content/80" :title="rule.peerId">
                  {{ peerLabel(rule.peerId) }}
                </span>
              </td>
              <td>
                <span class="font-mono text-[11px] text-base-content/60">
                  {{ rule.remoteProtocol }}://{{ rule.remoteHost }}:{{ rule.remotePort }}
                </span>
              </td>
              <td>
                <button
                  class="font-mono text-[11px] text-primary hover:underline"
                  @click="copyAddress(rule.localHost, rule.localPort, `m-${rule.id}`)"
                >
                  {{ rule.localHost }}:{{ rule.localPort }}
                </button>
              </td>
              <td
                class="text-[11px] text-base-content/40 truncate max-w-36"
                :title="rule.note ?? ''"
              >
                {{ rule.note ?? "–" }}
              </td>
              <td class="font-mono tabular-nums text-xs text-right text-base-content/40">
                {{ formatRelative(rule.createdAt) }}
              </td>
              <td>
                <div class="flex items-center justify-end gap-1">
                  <button class="btn btn-xs btn-ghost" @click="toggleMapping(rule)">
                    {{ rule.enabled ? t("common.pause") : t("common.resume") }}
                  </button>
                  <button
                    class="btn btn-xs btn-error"
                    :disabled="deletingId === rule.id"
                    @click="removeMapping(rule)"
                  >
                    {{ deletingId === rule.id ? "…" : "delete" }}
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>

    <!-- pull dialog -->
    <dialog class="modal" :class="{ 'modal-open': pullOpen }">
      <div class="modal-box bg-base-100 border border-base-300 max-w-lg">
        <h3 class="text-[13px] font-semibold text-base-content mb-1">
          {{ t("node.pullTitle") }}
        </h3>
        <p class="text-[11px] text-base-content/60 mb-3 font-mono">
          {{ pullDraft.protocol }}://{{ pullDraft.peerId }}:{{ pullDraft.remotePort }}
        </p>

        <div class="grid grid-cols-2 gap-2">
          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">{{
              t("node.localHost")
            }}</span>
            <input
              v-model="pullDraft.localHost"
              class="input input-bordered input-sm font-mono mt-0.5"
            />
          </label>
          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">{{
              t("node.localPort")
            }}</span>
            <input
              v-model="pullDraft.localPort"
              class="input input-bordered input-sm font-mono mt-0.5"
              inputmode="numeric"
            />
          </label>
        </div>

        <label class="block mt-2">
          <span class="text-[10px] uppercase tracking-wide text-base-content/40">{{
            t("node.note")
          }}</span>
          <input
            v-model="pullDraft.note"
            class="input input-bordered input-sm mt-0.5"
            :placeholder="t('node.notePlaceholder')"
          />
        </label>

        <p class="text-[10.5px] text-base-content/40 mt-2">
          {{
            t("node.mappingHint", {
              local: `${pullDraft.localHost}:${pullDraft.localPort || "?"}`,
              remote: `${pullDraft.remoteHost}:${pullDraft.remotePort}`,
              peer: pullDraft.peerId,
            })
          }}
        </p>

        <div class="flex justify-end gap-1.5 mt-3">
          <button class="btn btn-sm" @click="pullOpen = false">{{ t("common.cancel") }}</button>
          <button class="btn btn-sm btn-primary" :disabled="submitting" @click="submitPull">
            <span v-if="submitting" class="loading loading-spinner loading-xs" />
            <span v-else>{{ t("node.createMapping") }}</span>
          </button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop">
        <button @click="pullOpen = false">{{ t("common.close") }}</button>
      </form>
    </dialog>
  </div>
</template>
