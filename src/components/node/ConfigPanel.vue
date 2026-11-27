<script setup lang="ts">
/**
 * Configuration editor.
 *
 * Two layers, mirroring the backend:
 *   - static   — fixed at boot (id, secret, peers, listeners, web_api)
 *   - hot      — replaceable at runtime through `POST /api/config/hot-reload`
 *
 * The hot-reload endpoint expects `{ secret?, config: {...} }`, where `secret`
 * is only required when the running config has hot reload enabled with a
 * secret. Fields left as "inherit" are omitted from the patch entirely, so the
 * server keeps its current value rather than being reset.
 */
import { computed, reactive, ref } from "vue";
import Panel from "../ui/Panel.vue";
import Pill from "../ui/Pill.vue";
import { getJson, postJson } from "../../lib/api";
import { normalizeConfig } from "../../lib/normalize";
import type { RawConfig, RawHotConfig, RawStaticConfig } from "../../types/api";
import { selfPeer, statusRef } from "../../stores/status";
import { t } from "../../lib/i18n";

type TriState = "inherit" | "true" | "false";

interface FormState {
  metadataText: string;
  whitelistText: string;
  relayAllPeerRpc: TriState;
  disableEncryption: TriState;
  foreignRelayBpsLimit: string;
  uploadDir: string;
  logPath: string;
  hotReloadEnable: TriState;
  hotReloadSecret: string;
}

function emptyForm(): FormState {
  return {
    metadataText: "",
    whitelistText: "",
    relayAllPeerRpc: "inherit",
    disableEncryption: "inherit",
    foreignRelayBpsLimit: "",
    uploadDir: "",
    logPath: "",
    hotReloadEnable: "inherit",
    hotReloadSecret: "",
  };
}

const staticConfig = ref<RawStaticConfig | null>(null);
const hotConfig = ref<RawHotConfig | null>(null);
const form = reactive<FormState>(emptyForm());

const loading = ref(false);
const saving = ref(false);
const loadError = ref<string | null>(null);
const saveError = ref<string | null>(null);
const saveNotice = ref<string | null>(null);

/** Only needed when the server has hot reload gated by a secret. */
const authSecret = ref("");

const hotReloadGated = computed(() => hotConfig.value?.hot_reload?.enable === true);

function triFromBoolean(value: boolean | null | undefined): TriState {
  if (value === true) return "true";
  if (value === false) return "false";
  return "inherit";
}

function triToBoolean(value: TriState): boolean | null {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function formatJsonText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "";
  }
}

function hydrate(hot: RawHotConfig | null): void {
  form.metadataText = formatJsonText(hot?.metadata ?? null);
  form.whitelistText = Array.isArray(hot?.relay_network_whitelist)
    ? hot.relay_network_whitelist.join("\n")
    : "";
  form.relayAllPeerRpc = triFromBoolean(hot?.relay_all_peer_rpc);
  form.disableEncryption = triFromBoolean(hot?.disable_encryption);
  form.foreignRelayBpsLimit =
    typeof hot?.foreign_relay_bps_limit === "number" ? String(hot.foreign_relay_bps_limit) : "";
  form.uploadDir = hot?.upload_dir ?? "";
  form.logPath = hot?.log ?? "";
  form.hotReloadEnable = triFromBoolean(hot?.hot_reload?.enable);
  form.hotReloadSecret = hot?.hot_reload?.secret ?? "";
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = null;
  saveError.value = null;
  try {
    const raw = await getJson<RawConfig>("/config");
    const normalized = normalizeConfig(raw);
    staticConfig.value = normalized.staticConfig;
    hotConfig.value = normalized.hotConfig;
    hydrate(normalized.hotConfig);
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : "Could not load configuration";
  } finally {
    loading.value = false;
  }
}

void load();

/**
 * Build the patch from non-"inherit" fields only, so untouched settings keep
 * their server-side value.
 */
function buildPatch(): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  const metadataText = form.metadataText.trim();
  if (metadataText) {
    try {
      const parsed = JSON.parse(metadataText) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        patch.metadata = parsed;
      } else {
        throw new Error("metadata must be a JSON object");
      }
    } catch (error) {
      throw new Error(
        `Metadata is not valid JSON: ${error instanceof Error ? error.message : "parse error"}`,
      );
    }
  } else if (form.metadataText !== "" && hotConfig.value?.metadata) {
    // Explicitly cleared: send an empty object so the server drops the map.
    patch.metadata = {};
  }

  const whitelist = form.whitelistText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (whitelist.length > 0) {
    patch.relay_network_whitelist = whitelist;
  }

  const relayAll = triToBoolean(form.relayAllPeerRpc);
  if (relayAll !== null) patch.relay_all_peer_rpc = relayAll;

  const disableEncryption = triToBoolean(form.disableEncryption);
  if (disableEncryption !== null) patch.disable_encryption = disableEncryption;

  const bpsLimit = form.foreignRelayBpsLimit.trim();
  if (bpsLimit) {
    const parsed = Number.parseInt(bpsLimit, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error("Foreign relay limit must be a non-negative integer");
    }
    patch.foreign_relay_bps_limit = parsed;
  }

  if (form.uploadDir.trim()) patch.upload_dir = form.uploadDir.trim();
  if (form.logPath.trim()) patch.log = form.logPath.trim();

  const hotEnable = triToBoolean(form.hotReloadEnable);
  if (hotEnable !== null) {
    patch.hot_reload = {
      enable: hotEnable,
      secret: form.hotReloadSecret.trim() || null,
    };
  }

  return patch;
}

async function save(): Promise<void> {
  saveError.value = null;
  saveNotice.value = null;

  let patch: Record<string, unknown>;
  try {
    patch = buildPatch();
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : "Invalid input";
    return;
  }

  if (Object.keys(patch).length === 0) {
    saveNotice.value =
      "Nothing to apply — every input input-bordered input-sm is inheriting its current value.";
    return;
  }

  saving.value = true;
  try {
    const body: Record<string, unknown> = { config: patch };
    if (authSecret.value.trim()) body.secret = authSecret.value.trim();

    const raw = await postJson<RawConfig>("/config/hot-reload", body);
    const normalized = normalizeConfig(raw);
    staticConfig.value = normalized.staticConfig;
    hotConfig.value = normalized.hotConfig;
    hydrate(normalized.hotConfig);
    saveNotice.value = "Configuration applied.";
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : "Hot reload failed";
  } finally {
    saving.value = false;
  }
}

function reset(): void {
  hydrate(hotConfig.value);
  saveError.value = null;
  saveNotice.value = null;
}

const peerId = computed(() => statusRef.value?.peerId ?? selfPeer.value?.id ?? "—");
</script>

<template>
  <div class="grid grid-cols-1 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-2.5">
    <!-- static layer: read-only -->
    <Panel :title="t('node.staticConfig')" :subtitle="t('node.staticSubtitle')" flush>
      <template #actions>
        <Pill tone="idle" mono>{{ t("node.readOnly") }}</Pill>
      </template>

      <div v-if="loading" class="p-4 text-[11px] text-base-content/40">
        {{ t("common.loading") }}
      </div>

      <div v-else-if="loadError" class="p-4">
        <p class="text-[11.5px] text-error">{{ loadError }}</p>
        <button class="btn btn-xs mt-2" @click="load">{{ t("common.retry") }}</button>
      </div>

      <div v-else class="p-3 space-y-3">
        <div>
          <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-0.5">
            {{ t("topology.peerId") }}
          </p>
          <p class="font-mono text-[12px] text-base-content break-all">
            {{ staticConfig?.id ?? peerId }}
          </p>
        </div>

        <div>
          <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-0.5">
            {{ t("node.secret") }}
          </p>
          <p class="font-mono text-[11.5px] text-base-content/60">
            {{ staticConfig?.secret ? "••••••••" : t("node.notSet") }}
          </p>
          <p class="text-[10px] text-base-content/40 mt-0.5">
            {{ t("node.secretNote") }}
          </p>
        </div>

        <div>
          <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
            {{ t("node.listeners") }} ({{ staticConfig?.listeners?.length ?? 0 }})
          </p>
          <div class="space-y-0.5">
            <p
              v-for="l in staticConfig?.listeners ?? []"
              :key="l"
              class="font-mono text-[11px] text-base-content/60 bg-base-200 px-1.5 py-0.5 rounded"
            >
              {{ l }}
            </p>
            <p v-if="!staticConfig?.listeners?.length" class="text-[11px] text-base-content/40">
              {{ t("node.noListeners") }}
            </p>
          </div>
        </div>

        <div>
          <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
            {{ t("node.bootstrapPeers") }} ({{ staticConfig?.peers?.length ?? 0 }})
          </p>
          <div class="space-y-0.5 lg:max-h-40 lg:overflow-y-auto">
            <p
              v-for="p in staticConfig?.peers ?? []"
              :key="p"
              class="font-mono text-[11px] text-base-content/60 bg-base-200 px-1.5 py-0.5 rounded truncate"
              :title="p"
            >
              {{ p }}
            </p>
            <p v-if="!staticConfig?.peers?.length" class="text-[11px] text-base-content/40">none</p>
          </div>
        </div>

        <div>
          <p class="text-[10px] uppercase tracking-wide text-base-content/40 mb-1">
            {{ t("node.webApi") }}
          </p>
          <p class="font-mono text-[11px] text-base-content/60">
            {{ (staticConfig?.web_api as string[] | undefined)?.join(", ") || "—" }}
          </p>
        </div>
      </div>
    </Panel>

    <!-- hot layer: editable -->
    <Panel :title="t('node.hotConfig')" :subtitle="t('node.hotSubtitle')">
      <template #actions>
        <Pill v-if="hotReloadGated" tone="warn">{{ t("node.gated") }}</Pill>
        <button class="btn btn-xs btn-ghost" @click="reset">{{ t("node.reset") }}</button>
        <button class="btn btn-xs btn-primary" :disabled="saving" @click="save">
          <span v-if="saving" class="loading loading-spinner loading-xs" />
          <span v-else>{{ t("node.apply") }}</span>
        </button>
      </template>

      <div class="space-y-3">
        <div
          v-if="saveError"
          class="rounded-field border border-error/40 bg-error/10 px-2.5 py-1.5"
        >
          <p class="text-[11px] text-error break-words">{{ saveError }}</p>
        </div>
        <div
          v-if="saveNotice"
          class="rounded-field border border-success/40 bg-success/10 px-2.5 py-1.5"
        >
          <p class="text-[11px] text-success">{{ saveNotice }}</p>
        </div>

        <div
          v-if="hotReloadGated"
          class="rounded-field border border-warning/40 bg-warning/10 px-2.5 py-1.5"
        >
          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-warning">
              {{ t("node.hotReloadSecret") }}
            </span>
            <input
              v-model="authSecret"
              type="password"
              class="input input-bordered input-sm font-mono mt-0.5 w-full"
              :placeholder="t('node.secretRequired')"
            />
          </label>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">{{
              t("node.uploadDir")
            }}</span>
            <input
              v-model="form.uploadDir"
              class="input input-bordered input-sm font-mono mt-0.5 w-full"
              :placeholder="t('node.inherit')"
            />
          </label>

          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">{{
              t("node.logFile")
            }}</span>
            <input
              v-model="form.logPath"
              class="input input-bordered input-sm font-mono mt-0.5 w-full"
              :placeholder="t('node.inherit')"
            />
          </label>

          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.foreignRelayLimit") }}
            </span>
            <input
              v-model="form.foreignRelayBpsLimit"
              class="input input-bordered input-sm font-mono mt-0.5 w-full"
              inputmode="numeric"
              :placeholder="t('node.inherit')"
            />
          </label>

          <div class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.relayAllPeerRpc") }}
            </span>
            <select
              v-model="form.relayAllPeerRpc"
              class="select select-bordered select-sm mt-0.5 w-full"
            >
              <option value="inherit">{{ t("node.inherit") }}</option>
              <option value="true">{{ t("node.enabled") }}</option>
              <option value="false">{{ t("node.disabled") }}</option>
            </select>
          </div>

          <div class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.disableEncryption") }}
            </span>
            <select
              v-model="form.disableEncryption"
              class="select select-bordered select-sm mt-0.5 w-full"
            >
              <option value="inherit">{{ t("node.inherit") }}</option>
              <option value="true">{{ t("node.enabled") }}</option>
              <option value="false">{{ t("node.disabled") }}</option>
            </select>
            <p v-if="form.disableEncryption === 'true'" class="text-[10px] text-warning mt-0.5">
              {{ t("node.encryptionWarning") }}
            </p>
          </div>

          <div class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.hotReload") }}
            </span>
            <select
              v-model="form.hotReloadEnable"
              class="select select-bordered select-sm mt-0.5 w-full"
            >
              <option value="inherit">{{ t("node.inherit") }}</option>
              <option value="true">{{ t("node.enabled") }}</option>
              <option value="false">{{ t("node.disabled") }}</option>
            </select>
          </div>
        </div>

        <label v-if="form.hotReloadEnable === 'true'" class="block">
          <span class="text-[10px] uppercase tracking-wide text-base-content/40">
            {{ t("node.hotReloadSecret") }}
          </span>
          <input
            v-model="form.hotReloadSecret"
            type="password"
            class="input input-bordered input-sm font-mono mt-0.5 w-full"
            placeholder="optional"
          />
        </label>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.metadataJson") }}
            </span>
            <textarea
              v-model="form.metadataText"
              rows="6"
              class="textarea textarea-bordered textarea-sm font-mono mt-0.5 w-full resize-y"
              placeholder='{ "home": "https://example.com" }'
            />
          </label>

          <label class="block">
            <span class="text-[10px] uppercase tracking-wide text-base-content/40">
              {{ t("node.relayWhitelist") }}
            </span>
            <textarea
              v-model="form.whitelistText"
              rows="6"
              class="textarea textarea-bordered textarea-sm font-mono mt-0.5 w-full resize-y"
              placeholder="peer-id-one&#10;peer-id-two"
            />
          </label>
        </div>

        <p class="text-[10px] text-base-content/40 leading-relaxed">
          {{ t("node.emptyFieldNote") }}
        </p>
      </div>
    </Panel>
  </div>
</template>
