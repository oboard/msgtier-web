<script setup lang="ts">
/**
 * ChatComposer — the message input row.
 *
 * Everything is a DaisyUI component: `textarea`, `button`, `modal`. The attach
 * controls are hidden for channels, which accept text only.
 */
import { computed, ref } from "vue";
import {
  chatError,
  sendAttachment,
  sendChannel,
  sendServerPath,
  sendText,
  sending,
  socketConnected,
} from "../../stores/chat";
import { t } from "../../lib/i18n";

interface Props {
  target: string;
  /** Channels are request/response and cannot take attachments. */
  isChannel: boolean;
  channelState?: string | null;
}

const props = withDefaults(defineProps<Props>(), { channelState: null });

const draft = ref("");
const uploading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const pathDialog = ref(false);
const serverPath = ref("");

const busy = computed(() => sending.value || uploading.value);

const canSend = computed(() => {
  if (!draft.value.trim() || busy.value) return false;
  if (props.isChannel) {
    return !props.channelState || props.channelState === "ready";
  }
  return socketConnected.value;
});

const hint = computed(() => {
  if (props.isChannel) {
    if (props.channelState && props.channelState !== "ready") {
      return `channel is ${props.channelState}`;
    }
    return t("chat.channelHint");
  }
  if (!socketConnected.value) return t("chat.socketReconnecting");
  return t("chat.enterToSend");
});

async function submit(): Promise<void> {
  const text = draft.value.trim();
  if (!text || !canSend.value) return;
  draft.value = "";

  if (props.isChannel) {
    await sendChannel(props.target, text);
  } else {
    sendText(props.target, text);
  }
}

async function onFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (files.length === 0) return;

  uploading.value = true;
  chatError.value = null;
  try {
    for (const file of files) {
      await sendAttachment(props.target, file);
    }
  } catch (error) {
    chatError.value =
      error instanceof Error
        ? `${t("chat.uploadFailed")}: ${error.message}`
        : t("chat.uploadFailed");
  } finally {
    uploading.value = false;
    input.value = "";
  }
}

async function onPaste(event: ClipboardEvent): Promise<void> {
  if (props.isChannel) return;

  const files: File[] = [];
  for (const item of Array.from(event.clipboardData?.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  if (files.length === 0) return;

  event.preventDefault();
  uploading.value = true;
  chatError.value = null;
  try {
    for (const file of files) await sendAttachment(props.target, file);
  } catch (error) {
    chatError.value =
      error instanceof Error
        ? `${t("chat.uploadFailed")}: ${error.message}`
        : t("chat.uploadFailed");
  } finally {
    uploading.value = false;
  }
}

async function registerPath(): Promise<void> {
  const path = serverPath.value.trim();
  if (!path) return;

  try {
    await sendServerPath(props.target, path);
    pathDialog.value = false;
    serverPath.value = "";
  } catch (error) {
    chatError.value =
      error instanceof Error
        ? `${t("chat.registerFailed")}: ${error.message}`
        : t("chat.registerFailed");
  }
}
</script>

<template>
  <div class="border-t border-base-300 p-2">
    <div class="flex items-end gap-1.5">
      <template v-if="!isChannel">
        <input ref="fileInput" type="file" multiple class="hidden" @change="onFiles" />
        <button
          class="btn btn-sm btn-square btn-ghost"
          :disabled="uploading || !socketConnected"
          :title="t('chat.attachFiles')"
          @click="fileInput?.click()"
        >
          <span v-if="uploading" class="loading loading-spinner loading-xs" />
          <svg
            v-else
            class="size-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          >
            <path d="M21 12.5l-8 8a5 5 0 01-7-7l8-8a3.5 3.5 0 015 5l-8 8a2 2 0 01-3-3l7-7" />
          </svg>
        </button>
        <button
          class="btn btn-sm btn-square btn-ghost"
          :disabled="!socketConnected"
          :title="t('chat.shareServerFile')"
          @click="pathDialog = true"
        >
          <svg
            class="size-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          >
            <path d="M4 7h16M4 12h10M4 17h7" />
          </svg>
        </button>
      </template>

      <textarea
        v-model="draft"
        rows="1"
        class="textarea textarea-bordered textarea-sm flex-1 resize-none font-mono text-xs max-h-24"
        :placeholder="isChannel ? t('chat.channelPlaceholder') : t('chat.messagePlaceholder')"
        @keydown.enter.exact.prevent="submit"
        @paste="onPaste"
      />

      <button class="btn btn-sm btn-primary shrink-0" :disabled="!canSend" @click="submit">
        <span v-if="sending" class="loading loading-spinner loading-xs" />
        <span v-else>{{ t("common.send") }}</span>
      </button>
    </div>

    <p class="text-[10px] text-base-content/35 mt-1">{{ hint }}</p>

    <dialog class="modal" :class="{ 'modal-open': pathDialog }">
      <div class="modal-box bg-base-100 border border-base-300">
        <h3 class="text-sm font-semibold mb-1">{{ t("chat.serverFileTitle") }}</h3>
        <p class="text-xs text-base-content/50 mb-3">
          {{ t("chat.serverFileDesc") }}
        </p>
        <input
          v-model="serverPath"
          class="input input-bordered input-sm w-full font-mono text-xs"
          placeholder="/absolute/path/to/file"
          @keydown.enter="registerPath"
        />
        <div class="modal-action">
          <button class="btn btn-sm" @click="pathDialog = false">{{ t("common.cancel") }}</button>
          <button
            class="btn btn-sm btn-primary"
            :disabled="!serverPath.trim()"
            @click="registerPath"
          >
            {{ t("common.send") }}
          </button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop">
        <button @click="pathDialog = false">{{ t("common.close") }}</button>
      </form>
    </dialog>
  </div>
</template>
