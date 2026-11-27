<script setup lang="ts">
/**
 * MessageBubble — one chat message.
 *
 * Uses DaisyUI's `chat` component. Text is rendered through the sanitizing
 * markdown renderer; never `v-html` a raw payload.
 */
import { computed } from "vue";
import type { ChatMessage } from "../../types/model";
import { formatBytes, formatClock, shortenId } from "../../lib/format";
import { objectUrl } from "../../lib/api";
import { renderChatMarkdown } from "../../lib/markdown";
import { t } from "../../lib/i18n";

interface Props {
  message: ChatMessage;
  /** Suppress the sender line when the previous bubble is the same person. */
  grouped?: boolean;
}

const props = withDefaults(defineProps<Props>(), { grouped: false });

const html = computed(() =>
  props.message.kind === "text" ? renderChatMarkdown(props.message.text) : "",
);

const downloadHref = computed(() => {
  const a = props.message.attachment;
  if (!a) return "#";
  return objectUrl(a.id, props.message.sourceId, a.filename);
});
</script>

<template>
  <div
    class="chat"
    :class="[message.isSelf ? 'chat-end' : 'chat-start', grouped ? 'mt-0' : 'mt-2']"
  >
    <div v-if="!grouped" class="chat-header text-[10.5px] text-base-content/50 mb-0.5">
      {{ message.isSelf ? t("chat.you") : shortenId(message.sourceId, 10, 4) }}
      <time class="ml-1.5 font-mono text-[9.5px] text-base-content/35">
        {{ formatClock(message.timestamp) }}
      </time>
      <span v-if="message.pending" class="ml-1.5 text-[9.5px] text-base-content/35">{{
        t("chat.sending")
      }}</span>
      <span v-else-if="message.failed" class="ml-1.5 text-[9.5px] text-error">{{
        t("chat.failed")
      }}</span>
    </div>

    <div
      class="chat-bubble text-[12.5px] leading-relaxed [--chat-bubble-max:min(34rem,78%)] max-w-[min(34rem,78%)]"
      :class="message.isSelf ? 'chat-bubble-primary' : 'chat-bubble-neutral'"
    >
      <!-- text -->
      <div v-if="message.kind === 'text'" class="break-words" v-html="html" />

      <!-- image -->
      <figure v-else-if="message.kind === 'image' && message.attachment" class="space-y-1">
        <img
          :src="downloadHref"
          :alt="message.attachment.filename"
          class="max-w-56 rounded-box border border-base-300"
          loading="lazy"
        />
        <figcaption class="flex items-center justify-between gap-2">
          <span class="text-[10px] opacity-70 truncate">{{ message.attachment.filename }}</span>
          <a
            :href="downloadHref"
            :download="message.attachment.filename"
            class="link text-[10px] shrink-0"
          >
            {{ t("common.download") }}
          </a>
        </figcaption>
      </figure>

      <!-- video -->
      <figure v-else-if="message.kind === 'video' && message.attachment" class="space-y-1">
        <video controls class="max-w-64 rounded-box border border-base-300">
          <source :src="downloadHref" :type="message.attachment.type" />
        </video>
        <figcaption class="text-[10px] opacity-70 truncate">
          {{ message.attachment.filename }}
        </figcaption>
      </figure>

      <!-- file -->
      <a
        v-else-if="message.attachment"
        :href="downloadHref"
        :download="message.attachment.filename"
        class="flex items-center gap-2 hover:opacity-80"
      >
        <svg
          class="size-5 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M14 3v5h5M6 3h8l5 5v13H6z" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span class="min-w-0">
          <span class="block text-[11.5px] truncate">{{ message.attachment.filename }}</span>
          <span class="block text-[10px] opacity-70">
            {{ formatBytes(message.attachment.size) }} · {{ message.attachment.type }}
          </span>
        </span>
      </a>
    </div>
  </div>
</template>
