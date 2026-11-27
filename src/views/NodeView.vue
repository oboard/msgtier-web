<script setup lang="ts">
/**
 * Node — everything that mutates or inspects this node itself.
 *
 * Consolidates three previously scattered surfaces into one page:
 *   - port forwarding (was a 579-line card bg-base-100 border border-base-300 on the network page)
 *   - the script runner
 *   - the configuration editor, which existed as `ConfigPanel.vue` but was
 *     never mounted anywhere, so its code was dead
 */
import { computed, ref } from "vue";
import PageHeader from "../components/layout/PageHeader.vue";
import PortForwardsPanel from "../components/node/PortForwardsPanel.vue";
import ScriptRunnerPanel from "../components/node/ScriptRunnerPanel.vue";
import ConfigPanel from "../components/node/ConfigPanel.vue";
import { selfPeer } from "../stores/status";
import { t } from "../lib/i18n";

type Tab = "ports" | "scripts" | "config";

const activeTab = ref<Tab>("ports");

const tabIds: Tab[] = ["ports", "scripts", "config"];

const tabs = computed(() =>
  tabIds.map((id) => ({
    id,
    label:
      id === "ports"
        ? t("node.tabPorts")
        : id === "scripts"
          ? t("node.tabScripts")
          : t("node.tabConfig"),
  })),
);
</script>

<template>
  <div>
    <PageHeader
      :title="t('node.title')"
      :description="t('node.description', { id: selfPeer?.id ?? 'this node' })"
    />

    <!-- DaisyUI tabs -->
    <div role="tablist" class="tabs tabs-border mb-3">
      <a
        v-for="tab in tabs"
        :key="tab.id"
        role="tab"
        class="tab gap-1.5 whitespace-nowrap"
        :class="{ 'tab-active': activeTab === tab.id }"
        :aria-selected="activeTab === tab.id"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </a>
    </div>

    <!-- Panels are kept mounted so their loaded data survives tab switches;
         `v-show` avoids refetching port scans on every visit. -->
    <div v-show="activeTab === 'ports'">
      <PortForwardsPanel />
    </div>
    <div v-show="activeTab === 'scripts'">
      <ScriptRunnerPanel />
    </div>
    <div v-show="activeTab === 'config'">
      <ConfigPanel />
    </div>
  </div>
</template>
