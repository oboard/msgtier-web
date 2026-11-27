<script setup lang="ts">
/**
 * ConversationList — the chat sidebar.
 *
 * Used as a standalone screen on narrow viewports (each row navigates to
 * `/chat/:target`) and as the left column on wide ones. It owns no message
 * state; it only reads the conversation list derived from node status.
 */
import { useRouter } from "vue-router";
import { conversations, BROADCAST } from "../../stores/chat";
import EmptyState from "../ui/EmptyState.vue";
import { t } from "../../lib/i18n";

interface Props {
  /** Currently open conversation key, or null. */
  active?: string | null;
}

const props = withDefaults(defineProps<Props>(), { active: null });

const router = useRouter();

function open(key: string): void {
  router.push({ name: "chat-target", params: { target: key } });
}
</script>

<template>
  <ul class="menu menu-sm w-full p-1.5 gap-0.5">
    <li v-for="conv in conversations" :key="conv.key">
      <button
        class="flex items-start gap-2"
        :class="props.active === conv.key ? 'menu-active' : ''"
        @click="open(conv.key)"
      >
        <span
          class="mt-1.5 size-1.5 rounded-full shrink-0"
          :class="
            conv.kind === 'broadcast'
              ? 'bg-primary'
              : conv.isChannel
                ? conv.state === 'ready'
                  ? 'bg-success'
                  : 'bg-warning'
                : 'bg-info'
          "
        />
        <span class="min-w-0 flex-1">
          <span class="block text-[12.5px] truncate">{{ conv.label }}</span>
          <span class="block text-[10px] text-base-content/40 truncate">
            {{ conv.subtitle }}
          </span>
        </span>
        <span
          v-if="conv.isChannel && conv.state"
          class="badge badge-xs shrink-0"
          :class="conv.state === 'ready' ? 'badge-success' : 'badge-warning'"
        >
          {{ conv.state }}
        </span>
      </button>
    </li>
  </ul>

  <EmptyState
    v-if="conversations.length === 1"
    compact
    :title="t('chat.onlyGlobal')"
    :description="t('chat.onlyGlobalDesc')"
  />

  <p v-if="props.active === BROADCAST" class="px-3 pb-2 text-[10px] text-base-content/30 lg:hidden">
    {{ t("chat.everyConnectedPeer") }}
  </p>
</template>
