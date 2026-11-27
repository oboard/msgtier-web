<script setup lang="ts">
/**
 * ChatLayout — the responsive shell for the chat section.
 *
 * Two screens, one route tree:
 *
 *  - narrow (< lg): the conversation list is the base screen. Opening a
 *    conversation pushes the thread as its own screen, with a back control in
 *    its header. This is real routing, so the browser/OS back gesture works.
 *  - wide (>= lg): list and thread are visible together, list on the left.
 *
 * The route is the single source of truth for which conversation is open:
 * `/chat` means none, `/chat/:target` means one.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import ConversationList from "../components/chat/ConversationList.vue";
import PageHeader from "../components/layout/PageHeader.vue";
import Panel from "../components/ui/Panel.vue";
import {
  BROADCAST,
  startChat,
  stopChat,
  syncSelfId,
  selfId,
  socketConnected,
} from "../stores/chat";
import { t } from "../lib/i18n";

const route = useRoute();

const activeTarget = computed(() => {
  const param = route.params.target;
  return typeof param === "string" && param.length > 0 ? param : null;
});

const router = useRouter();
const wide = ref(false);

let media: MediaQueryList | null = null;

function onViewportChange(event: MediaQueryListEvent | MediaQueryList): void {
  wide.value = event.matches;
  // On a wide screen the list and the thread share the page, so an empty
  // thread column would just be dead space: open the global channel instead.
  if (wide.value && activeTarget.value === null) {
    void router.replace({ name: "chat-target", params: { target: BROADCAST } });
  }
}

onMounted(() => {
  startChat();
  media = window.matchMedia("(min-width: 1024px)");
  onViewportChange(media);
  media.addEventListener("change", onViewportChange);
});

onBeforeUnmount(() => {
  stopChat();
  media?.removeEventListener("change", onViewportChange);
  media = null;
});

watch(selfId, () => syncSelfId());
</script>

<template>
  <div>
    <PageHeader :title="t('chat.title')" :description="t('chat.description')" />

    <!-- Height excludes the page header above. -->
    <div class="h-[calc(100vh-11rem)] min-h-100">
      <!-- narrow: list and thread are alternative screens -->
      <div class="lg:hidden h-full">
        <RouterView v-slot="{ Component, route: current }">
          <component :is="Component" :key="current.path" />
        </RouterView>
      </div>

      <!-- wide: list beside thread -->
      <div class="hidden lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] gap-2.5 h-full">
        <Panel :title="t('chat.conversations')" flush scroll class="min-h-0 overflow-hidden">
          <template #actions>
            <span class="badge badge-xs" :class="socketConnected ? 'badge-success' : 'badge-error'">
              {{ socketConnected ? t("common.live") : t("common.offline") }}
            </span>
          </template>
          <ConversationList :active="activeTarget" />
        </Panel>

        <Panel flush class="min-h-0 overflow-hidden" body-class="flex flex-col">
          <RouterView v-slot="{ Component, route: current }">
            <component :is="Component" :key="current.path" />
          </RouterView>
        </Panel>
      </div>
    </div>
  </div>
</template>
