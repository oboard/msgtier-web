<script setup lang="ts">
/**
 * ChatEmptyView — the conversation list as a standalone screen.
 *
 * This is what `/chat` renders. On a narrow viewport it fills the screen; on a
 * wide viewport the layout already shows the list, so this view stays out of the
 * way and lets the layout's placeholder speak for the empty thread.
 */
import ConversationList from "../components/chat/ConversationList.vue";
import { t } from "../lib/i18n";
import { socketConnected } from "../stores/chat";
</script>

<template>
  <!-- Narrow: the list IS the screen -->
  <div
    class="lg:hidden h-full flex flex-col bg-base-100 border border-base-300 rounded-box overflow-hidden"
  >
    <header class="flex items-center gap-2 px-3 py-2.5 border-b border-base-300 shrink-0">
      <div class="min-w-0 flex-1">
        <h2 class="text-[13px] font-semibold">{{ t("chat.conversations") }}</h2>
        <p class="text-[10px] text-base-content/40">{{ t("chat.conversationsSubtitle") }}</p>
      </div>
      <span class="badge badge-xs" :class="socketConnected ? 'badge-success' : 'badge-error'">
        {{ socketConnected ? t("common.live") : t("common.offline") }}
      </span>
    </header>
    <div class="flex-1 overflow-y-auto min-h-0">
      <ConversationList :active="null" />
    </div>
  </div>

  <!-- Wide: the layout supplies both columns, so nothing extra is needed. -->
</template>
