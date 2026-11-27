<script setup lang="ts">
/**
 * Script runner.
 *
 * Nodes advertise scripts in their metadata; running one is a `POST /api/send`
 * with `kind: script`, a `target` header, and the command as the plain-text
 * body. The reply is raw stdout, so it is rendered as text — never as HTML.
 *
 * ANSI escape sequences and control characters are stripped, because terminal
 * tools (fastfetch) fill the output with cursor movement codes.
 */
import { computed, reactive, ref } from "vue";
import Panel from "../ui/Panel.vue";
import Pill from "../ui/Pill.vue";
import EmptyState from "../ui/EmptyState.vue";
import { postText } from "../../lib/api";
import { statusRef } from "../../stores/status";
import { formatClock } from "../../lib/format";
import { t } from "../../lib/i18n";
import type { Peer, PeerScript } from "../../types/model";

interface RunState {
  running: boolean;
  output: string | null;
  error: string | null;
  statusCode: number | null;
  finishedAt: number | null;
}

interface PeerScripts {
  peer: Peer;
  scripts: PeerScript[];
}

const argsByPeer = reactive<Record<string, string>>({});
const stateByKey = reactive<Record<string, RunState>>({});
const expandedKey = ref<string | null>(null);

const peersWithScripts = computed<PeerScripts[]>(() => {
  const peers = statusRef.value?.peers ?? [];
  return peers
    .map((peer) => ({ peer, scripts: peer.scripts }))
    .filter((entry) => entry.scripts.length > 0)
    .sort((a, b) => {
      // Local node first, then alphabetical.
      if (a.peer.isSelf !== b.peer.isSelf) return a.peer.isSelf ? -1 : 1;
      return a.peer.id.localeCompare(b.peer.id);
    });
});

const totalScripts = computed(() =>
  peersWithScripts.value.reduce((sum, entry) => sum + entry.scripts.length, 0),
);

function runState(key: string): RunState {
  if (!stateByKey[key]) {
    stateByKey[key] = {
      running: false,
      output: null,
      error: null,
      statusCode: null,
      finishedAt: null,
    };
  }
  return stateByKey[key];
}

/**
 * Strip ANSI escape sequences, then any remaining C0 control characters other
 * than tab and newline. Terminal tools such as `fastfetch` otherwise emit
 * hundreds of cursor-movement codes into the output pane.
 *
 * The patterns are built from character codes rather than written as literal
 * escapes so the intent stays readable and the linter does not flag them as
 * control characters embedded in a regular expression.
 */
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

/** CSI sequences: ESC [ params intermediates final-byte. */
const ANSI_CSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, "g");

/** OSC sequences: ESC ] ... BEL. */
const ANSI_OSC = new RegExp(`${ESC}\\][^${BEL}]*${BEL}`, "g");

/**
 * C0 controls except TAB (9), LF (10), and CR (13) — CR is dropped separately
 * so CRLF output does not leave stray characters behind.
 */
// eslint-disable-next-line no-control-regex -- deliberate: this strips control characters
const C0_CONTROLS = new RegExp(
  `[${String.fromCharCode(1)}-${String.fromCharCode(8)}${String.fromCharCode(11)}-${String.fromCharCode(12)}${String.fromCharCode(14)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  "g",
);

function sanitizeOutput(raw: string): string {
  return raw
    .replace(ANSI_CSI, "")
    .replace(ANSI_OSC, "")
    .replace(C0_CONTROLS, "")
    .replace(/\r\n?/g, "\n");
}

async function runScript(peer: Peer, script: PeerScript): Promise<void> {
  const key = `${peer.id}:${script.name}`;
  const state = runState(key);

  const args = (argsByPeer[peer.id] ?? "").trim();
  const command = args ? `${script.name} ${args}` : script.name;

  state.running = true;
  state.error = null;
  state.output = null;
  state.statusCode = null;
  expandedKey.value = key;

  try {
    const result = await postText("/send", command, {
      target: peer.id,
      kind: "script",
      timeout: "30000",
    });

    state.statusCode = result.status;
    const cleaned = sanitizeOutput(result.text);

    if (!result.ok) {
      state.error = cleaned || `Request failed with HTTP ${result.status}`;
    } else {
      state.output = cleaned.length > 0 ? cleaned : "(no output)";
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : "Run failed";
  } finally {
    state.running = false;
    state.finishedAt = Date.now();
  }
}

function toggle(key: string): void {
  expandedKey.value = expandedKey.value === key ? null : key;
}

const anyRunning = computed(() => Object.values(stateByKey).some((s) => s.running));
</script>

<template>
  <Panel :title="t('node.scripts')" :subtitle="t('node.scriptsSubtitle')" flush>
    <template #actions>
      <Pill tone="idle" mono>{{ peersWithScripts.length }} {{ t("node.nodes") }}</Pill>
      <Pill tone="idle" mono>{{ totalScripts }} scripts</Pill>
      <Pill v-if="anyRunning" tone="warn" dot pulse>{{ t("node.running") }}</Pill>
    </template>

    <EmptyState
      v-if="peersWithScripts.length === 0"
      :title="t('node.noScripts')"
      :description="t('node.noScriptsDesc')"
    >
      <template #icon>
        <path d="M4 17l5-5-5-5M12 19h8" />
      </template>
    </EmptyState>

    <div v-else class="divide-y divide-[color:var(--color-base-300)]">
      <section v-for="entry in peersWithScripts" :key="entry.peer.id">
        <!-- peer header -->
        <div class="flex flex-wrap items-center gap-2 px-3 py-2 bg-base-100">
          <span class="size-1.5 rounded-full shrink-0 bg-success" />
          <span class="font-mono text-[12px] text-base-content truncate" :title="entry.peer.id">
            {{ entry.peer.id }}
          </span>
          <Pill v-if="entry.peer.isSelf" tone="accent">{{ t("node.self") }}</Pill>
          <Pill tone="idle" mono>v{{ entry.peer.version }}</Pill>

          <div class="ml-auto flex items-center gap-1.5">
            <input
              v-model="argsByPeer[entry.peer.id]"
              class="input input-bordered input-sm font-mono h-6 text-[10px] w-40"
              :placeholder="t('node.extraArgs')"
            />
          </div>
        </div>

        <!-- script buttons -->
        <div class="px-3 py-2 flex flex-wrap gap-1.5">
          <button
            v-for="script in entry.scripts"
            :key="`${entry.peer.id}:${script.name}`"
            class="btn btn-xs"
            :class="runState(`${entry.peer.id}:${script.name}`).running ? 'btn-primary' : ''"
            :disabled="runState(`${entry.peer.id}:${script.name}`).running"
            :title="script.command ?? script.name"
            @click="runScript(entry.peer, script)"
          >
            <span
              v-if="runState(`${entry.peer.id}:${script.name}`).running"
              class="loading loading-spinner loading-xs"
            />
            <span>{{ script.name }}</span>
            <span
              v-if="runState(`${entry.peer.id}:${script.name}`).statusCode !== null"
              class="text-[9px] opacity-60 font-mono"
            >
              {{ runState(`${entry.peer.id}:${script.name}`).statusCode }}
            </span>
          </button>
        </div>

        <!-- inline output for this peer's most recent run -->
        <template v-for="script in entry.scripts" :key="`out-${entry.peer.id}:${script.name}`">
          <div
            v-if="
              expandedKey === `${entry.peer.id}:${script.name}` &&
              (runState(`${entry.peer.id}:${script.name}`).output !== null ||
                runState(`${entry.peer.id}:${script.name}`).error !== null)
            "
            class="px-3 pb-2"
          >
            <div class="rounded-field border border-base-300/60 overflow-hidden">
              <div class="flex items-center justify-between px-2 py-1 bg-base-100">
                <span class="font-mono text-[10px] text-base-content/60 truncate">
                  {{ script.name }} · {{ entry.peer.id }}
                </span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <Pill
                    v-if="runState(`${entry.peer.id}:${script.name}`).statusCode !== null"
                    :tone="runState(`${entry.peer.id}:${script.name}`).error ? 'crit' : 'ok'"
                    mono
                  >
                    {{ runState(`${entry.peer.id}:${script.name}`).statusCode }}
                  </Pill>
                  <span class="text-[9.5px] text-base-content/40 font-mono">
                    {{ formatClock(runState(`${entry.peer.id}:${script.name}`).finishedAt) }}
                  </span>
                  <button
                    class="text-[9.5px] text-base-content/40 hover:text-base-content"
                    @click="toggle(`${entry.peer.id}:${script.name}`)"
                  >
                    {{ t("node.hide") }}
                  </button>
                </div>
              </div>
              <pre
                v-if="runState(`${entry.peer.id}:${script.name}`).error === null"
                class="p-2 text-[11px] leading-relaxed text-base-content/80 whitespace-pre-wrap break-words lg:max-h-64 lg:overflow-y-auto font-mono"
                >{{ runState(`${entry.peer.id}:${script.name}`).output }}</pre>
              <pre
                v-else
                class="p-2 text-[11px] leading-relaxed text-error whitespace-pre-wrap break-words lg:max-h-64 lg:overflow-y-auto font-mono"
                >{{ runState(`${entry.peer.id}:${script.name}`).error }}</pre>
            </div>
          </div>
        </template>
      </section>
    </div>
  </Panel>
</template>
