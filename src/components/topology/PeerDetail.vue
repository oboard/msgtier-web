<script setup lang="ts">
/**
 * PeerDetail — one peer's links and known addresses.
 *
 * Extracted from the topology page so the same content can be rendered in two
 * places: inline in the side column on wide screens, and inside a drawer on
 * narrow screens. Without this split, a narrow-screen tap selected a node but
 * the detail appeared far below the map, out of view.
 */
import Pill from "../ui/Pill.vue";
import { formatLatency, formatPercent, shortenId } from "../../lib/format";
import { t } from "../../lib/i18n";
import type { Peer } from "../../types/model";

interface Props {
  peer: Peer;
  /** Key of the row whose address was just copied, for inline feedback. */
  copiedKey: string | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: "copy", value: string, key: string): void;
}>();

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
  <div class="space-y-3">
    <div class="flex flex-wrap gap-1.5">
      <Pill :tone="peer.health >= 85 ? 'ok' : peer.health >= 60 ? 'info' : 'warn'">
        {{ t("topology.health") }} {{ peer.health }}
      </Pill>
      <Pill tone="idle" mono>v{{ peer.version }}</Pill>
      <Pill tone="idle"> {{ peer.connections.length }} {{ t("topology.linksCount") }} </Pill>
    </div>

    <div v-if="peer.home">
      <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
        {{ t("topology.home") }}
      </p>
      <a
        :href="peer.home"
        target="_blank"
        rel="noreferrer"
        class="text-[11px] text-primary hover:underline break-all font-mono"
      >
        {{ peer.home }}
      </a>
    </div>

    <div>
      <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
        {{ t("topology.links") }}
      </p>
      <div class="space-y-1">
        <div
          v-for="conn in peer.connections"
          :key="conn.id"
          class="rounded-box bg-base-200 px-2 py-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex items-center gap-1.5">
              <span
                class="size-1.5 rounded-full shrink-0"
                :class="conn.relay <= 1 ? 'bg-success' : 'bg-warning'"
              />
              <span class="text-[11px] text-base-content/80 font-mono truncate">
                {{ shortenId(conn.peerId, 10, 4) }}
              </span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="font-mono text-[10.5px] text-base-content/50">
                {{ formatLatency(conn.latency) }}
              </span>
              <span class="font-mono text-[10.5px] text-base-content/50">
                {{ formatPercent(conn.packetLossPct) }}
              </span>
              <Pill :tone="conn.relay <= 1 ? 'ok' : 'warn'" mono>
                {{ conn.relay <= 1 ? t("common.direct") : `${conn.relay}h` }}
              </Pill>
            </div>
          </div>

          <!-- Transport pairs for this link. The topology map deliberately omits
               these to stay readable; this is where they belong. -->
          <div v-if="conn.ports.length > 0" class="flex flex-wrap gap-1 mt-1.5">
            <span
              v-for="(port, i) in conn.ports"
              :key="`${conn.id}-${port.protocol}-${port.src}-${port.dst}-${i}`"
              class="badge badge-xs gap-1 font-mono"
              :class="
                port.protocol === 'tcp'
                  ? 'badge-info'
                  : port.protocol === 'ws' || port.protocol === 'wss'
                    ? 'badge-success'
                    : 'badge-ghost'
              "
            >
              <span class="uppercase">{{ port.protocol }}</span>
              <span class="opacity-60">{{ port.src }}→{{ port.dst }}</span>
            </span>
          </div>
        </div>
        <p v-if="peer.connections.length === 0" class="text-[11px] text-base-content/40">
          {{ t("topology.noActiveLinks") }}
        </p>
      </div>
    </div>

    <div>
      <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
        {{ t("topology.knownAddresses") }} ({{ peer.addresses.length }})
      </p>
      <div class="space-y-0.5 lg:max-h-48 lg:overflow-y-auto">
        <button
          v-for="addr in peer.addresses"
          :key="addr.raw"
          class="w-full flex items-center gap-1.5 px-1.5 py-1 rounded text-left hover:bg-base-200 transition-colors group"
          @click="emit('copy', addr.raw, `${peer.id}-${addr.raw}`)"
        >
          <Pill :tone="protocolTone(addr.protocol)" mono>{{ addr.protocol }}</Pill>
          <span class="font-mono text-[10.5px] text-base-content/60 truncate flex-1">
            {{ addr.host }}:{{ addr.port ?? "?" }}
          </span>
          <span class="text-[9px] text-base-content/40 shrink-0">
            {{
              props.copiedKey === `${peer.id}-${addr.raw}` ? t("common.copied") : t("common.copy")
            }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
