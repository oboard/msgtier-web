<script setup lang="ts">
/**
 * ChatThreadView — one conversation.
 *
 * On a narrow screen this is a pushed screen, so it carries a back control that
 * returns to the conversation list. On a wide screen the same header shows the
 * peer's live link metrics instead, since the list is already visible.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import MessageBubble from "../components/chat/MessageBubble.vue";
import ChatComposer from "../components/chat/ChatComposer.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import {
  BROADCAST,
  chatError,
  findConversation,
  historyHasMore,
  historyLoading,
  loadHistory,
  messagesFor,
  socketConnected,
  socketLatency,
} from "../stores/chat";
import { peerHistoryRef, statusRef } from "../stores/status";
import { formatBandwidth, formatLatency } from "../lib/format";
import { t } from "../lib/i18n";
import type { ChatMessage } from "../types/model";

const route = useRoute();
const router = useRouter();

const target = computed(() => {
  const param = route.params.target;
  return typeof param === "string" && param ? param : BROADCAST;
});

const conversation = computed(() => findConversation(target.value));

const thread = computed<ChatMessage[]>(() => messagesFor(target.value));

const threadEl = ref<HTMLElement | null>(null);
const stickToBottom = ref(true);

/** The peer behind this conversation, for the metrics strip. */
const peer = computed(() => {
  const peerId = conversation.value?.peerId;
  if (!peerId) return null;
  return statusRef.value?.peers.find((p) => p.id === peerId) ?? null;
});

const linkMetrics = computed(() => {
  const peerId = conversation.value?.peerId;
  if (!peerId) return null;
  const history = peerHistoryRef.value[peerId];
  const conn = peer.value?.connections[0] ?? null;
  return {
    latency: conn?.latency ?? null,
    bandwidth: conn?.bandwidthMbps ?? null,
    bandwidthHistory: history?.bandwidth ?? [],
  };
});

// Reload when the conversation changes.
watch(
  target,
  async (next) => {
    await loadHistory(next, true);
    await nextTick();
    scrollToBottom();
  },
  { immediate: true },
);

function scrollToBottom(): void {
  const el = threadEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

// Follow new messages only while the reader is already at the bottom.
watch(
  thread,
  async () => {
    if (!stickToBottom.value) return;
    await nextTick();
    scrollToBottom();
  },
  { deep: false },
);

function onScroll(): void {
  const el = threadEl.value;
  if (!el) return;

  stickToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80;

  if (el.scrollTop < 60 && historyHasMore.value && !historyLoading.value) {
    const previousHeight = el.scrollHeight;
    const previousTop = el.scrollTop;
    void loadHistory(target.value, false).then(async () => {
      await nextTick();
      // Hold the reader's position when older messages are prepended.
      el.scrollTop = previousTop + (el.scrollHeight - previousHeight);
    });
  }
}

/** Group consecutive messages from the same sender within two minutes. */
function isGrouped(index: number): boolean {
  if (index === 0) return false;
  const prev = thread.value[index - 1];
  const cur = thread.value[index];
  return prev.sourceId === cur.sourceId && cur.timestamp - prev.timestamp < 120_000;
}

function goBack(): void {
  router.push({ name: "chat" });
}

onMounted(() => {
  if (thread.value.length === 0) return;
  void nextTick(scrollToBottom);
});
</script>

<template>
  <!-- Narrow screen: thread is its own screen, list is the parent route -->
  <div
    class="lg:hidden h-full flex flex-col bg-base-100 border border-base-300 rounded-box overflow-hidden"
  >
    <header class="flex items-center gap-2 px-2 py-2 border-b border-base-300 shrink-0">
      <button
        class="btn btn-sm btn-square btn-ghost"
        :title="t('chat.backToConversations')"
        @click="goBack"
      >
        <svg
          class="size-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        >
          <path d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <div class="min-w-0 flex-1">
        <p class="text-[13px] font-semibold truncate">
          {{ conversation?.label ?? target }}
        </p>
        <p class="text-[10px] text-base-content/40 truncate">
          {{ conversation?.subtitle ?? "" }}
        </p>
      </div>
      <span class="badge badge-xs" :class="socketConnected ? 'badge-success' : 'badge-error'">
        {{ socketConnected ? t("common.live") : t("common.offline") }}
      </span>
    </header>

    <div ref="threadEl" class="flex-1 overflow-y-auto min-h-0 px-3 py-2" @scroll.passive="onScroll">
      <button
        v-if="historyHasMore"
        class="btn btn-xs btn-ghost w-full"
        :disabled="historyLoading"
        @click="loadHistory(target, false)"
      >
        {{ historyLoading ? t("common.loading") : t("chat.loadOlder") }}
      </button>

      <EmptyState
        v-if="!historyLoading && thread.length === 0"
        compact
        :title="t('chat.noMessages')"
        :description="
          target === BROADCAST ? t('chat.noMessagesBroadcast') : t('chat.noMessagesThread')
        "
      />

      <MessageBubble
        v-for="(msg, i) in thread"
        :key="msg.id"
        :message="msg"
        :grouped="isGrouped(i)"
      />
    </div>

    <div
      v-if="chatError"
      class="px-3 py-1.5 bg-error/10 border-t border-error/30 flex items-start gap-2"
    >
      <span class="text-[10.5px] text-error flex-1 break-words">{{ chatError }}</span>
      <button class="text-[10px] text-base-content/40" @click="chatError = null">
        {{ t("common.dismiss") }}
      </button>
    </div>

    <ChatComposer
      :target="target"
      :is-channel="conversation?.isChannel ?? false"
      :channel-state="conversation?.state ?? null"
    />
  </div>

  <!-- Wide screen: rendered inside the layout's right-hand panel -->
  <div class="hidden lg:flex flex-col h-full min-h-0">
    <header class="flex items-center gap-2 px-4 py-2.5 border-b border-base-300 shrink-0">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <p class="text-[13px] font-semibold truncate">
            {{ conversation?.label ?? target }}
          </p>
          <span v-if="conversation?.isChannel" class="badge badge-xs badge-primary">{{
            t("chat.channel")
          }}</span>
          <span v-else-if="target === BROADCAST" class="badge badge-xs badge-info">{{
            t("chat.broadcast")
          }}</span>
          <span v-else class="badge badge-xs badge-ghost">{{ t("chat.direct") }}</span>
        </div>
        <p class="text-[10.5px] text-base-content/40 truncate">
          {{ conversation?.subtitle ?? "" }}
        </p>
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <span
          v-if="linkMetrics?.latency !== null && linkMetrics"
          class="badge badge-xs badge-ghost font-mono"
        >
          {{ formatLatency(linkMetrics.latency) }}
        </span>
        <span
          v-if="linkMetrics?.bandwidth !== null && linkMetrics"
          class="badge badge-xs badge-ghost font-mono"
        >
          {{ formatBandwidth(linkMetrics.bandwidth) }}
        </span>
        <span v-if="socketLatency !== null" class="badge badge-xs badge-ghost font-mono">
          ws {{ socketLatency }}ms
        </span>
      </div>
    </header>

    <div ref="threadEl" class="flex-1 overflow-y-auto min-h-0 px-4 py-2" @scroll.passive="onScroll">
      <button
        v-if="historyHasMore"
        class="btn btn-xs btn-ghost w-full"
        :disabled="historyLoading"
        @click="loadHistory(target, false)"
      >
        {{ historyLoading ? t("common.loading") : t("chat.loadOlderMessages") }}
      </button>

      <EmptyState
        v-if="!historyLoading && thread.length === 0"
        compact
        :title="t('chat.noMessages')"
        :description="
          target === BROADCAST ? t('chat.noMessagesBroadcast') : t('chat.noMessagesThread')
        "
      />

      <MessageBubble
        v-for="(msg, i) in thread"
        :key="msg.id"
        :message="msg"
        :grouped="isGrouped(i)"
      />
    </div>

    <div
      v-if="chatError"
      class="px-4 py-1.5 bg-error/10 border-t border-error/30 flex items-start gap-2"
    >
      <span class="text-[10.5px] text-error flex-1 break-words">{{ chatError }}</span>
      <button class="text-[10px] text-base-content/40" @click="chatError = null">
        {{ t("common.dismiss") }}
      </button>
    </div>

    <ChatComposer
      :target="target"
      :is-channel="conversation?.isChannel ?? false"
      :channel-state="conversation?.state ?? null"
    />
  </div>
</template>
