<script setup lang="ts">
/**
 * StatusBar — the console's persistent footer.
 *
 * Shows the facts an operator needs without leaving any page: link state,
 * local node identity, listen endpoints, and when the last poll succeeded.
 */
import { computed } from "vue";
import { useRouter } from "vue-router";
import {
  connectionStateRef,
  lastErrorRef,
  lastSuccessAtRef,
  selfPeer,
  statusRef,
} from "../../stores/status";
import { formatClock, formatRelative } from "../../lib/format";
import { t } from "../../lib/i18n";
import Pill from "../ui/Pill.vue";

const router = useRouter();

const tone = computed(() => {
  switch (connectionStateRef.value) {
    case "connected":
      return "ok" as const;
    case "connecting":
      return "warn" as const;
    default:
      return "crit" as const;
  }
});

const label = computed(() => {
  switch (connectionStateRef.value) {
    case "connected":
      return t("common.connected");
    case "connecting":
      return t("common.connecting");
    default:
      return t("common.offline");
  }
});

const listeners = computed(() => statusRef.value?.listeners ?? []);
const peerCount = computed(() => statusRef.value?.peersCount ?? 0);
const knownCount = computed(() => statusRef.value?.knownPeers.length ?? 0);
const version = computed(() => selfPeer.value?.version ?? "–");
</script>

<template>
  <footer
    class="border-t border-base-300 bg-base-100 flex items-center gap-3 px-3 h-8 text-[11px] text-base-content/60 shrink-0 overflow-x-auto"
  >
    <Pill :tone="tone" dot :pulse="connectionStateRef === 'connected'" :label="label" />

    <span class="flex items-center gap-1.5 shrink-0">
      <span class="text-base-content/40">{{ t("status.node") }}</span>
      <button
        class="font-mono text-base-content/80 hover:text-primary transition-colors truncate max-w-40"
        :title="statusRef?.peerId ?? ''"
        @click="router.push('/node')"
      >
        {{ statusRef?.peerId ?? "—" }}
      </button>
      <span class="text-base-content/40">v{{ version }}</span>
    </span>

    <span class="w-px h-3.5 bg-base-300 shrink-0" />

    <span class="flex items-center gap-1 shrink-0">
      <span class="text-base-content/40">{{ t("status.peers") }}</span>
      <span class="font-mono tabular-nums text-xs text-right text-base-content/80">{{
        peerCount
      }}</span>
    </span>

    <span class="flex items-center gap-1 shrink-0">
      <span class="text-base-content/40">{{ t("status.known") }}</span>
      <span class="font-mono tabular-nums text-xs text-right text-base-content/80">{{
        knownCount
      }}</span>
    </span>

    <span class="w-px h-3.5 bg-base-300 shrink-0" />

    <!-- Listeners: the addresses this node accepts connections on. -->
    <span class="flex items-center gap-1.5 shrink-0 min-w-0">
      <span class="text-base-content/40">{{ t("status.listen") }}</span>
      <span class="flex items-center gap-1 min-w-0">
        <span
          v-for="l in listeners"
          :key="l.raw"
          class="badge badge-ghost badge-sm font-mono"
          :title="l.raw"
        >
          {{ l.protocol }}:{{ l.port ?? "?" }}
        </span>
        <span v-if="listeners.length === 0" class="text-base-content/40">none</span>
      </span>
    </span>

    <span class="ml-auto flex items-center gap-2 shrink-0 pl-2">
      <span v-if="lastErrorRef" class="text-error truncate max-w-56" :title="lastErrorRef">
        {{ lastErrorRef }}
      </span>
      <span v-else class="text-base-content/40">
        {{ t("status.updated") }} {{ formatRelative(lastSuccessAtRef) }}
      </span>
      <span
        v-if="lastSuccessAtRef"
        class="font-mono tabular-nums text-xs text-right text-base-content/40"
      >
        {{ formatClock(lastSuccessAtRef) }}
      </span>
    </span>
  </footer>
</template>
