<script setup lang="ts">
/**
 * Panel — a DaisyUI `card` with an optional header and footer.
 *
 * This exists only to give every surface the same header typography and to
 * pass through slots; all styling is DaisyUI/Tailwind utilities.
 */
interface Props {
  title?: string;
  subtitle?: string;
  /** Remove body padding, for edge-to-edge tables and charts. */
  flush?: boolean;
  /** Let the body scroll instead of the page. */
  scroll?: boolean;
  class?: string;
  /** Extra classes for the body, e.g. to make it a flex column. */
  bodyClass?: string;
}

const props = withDefaults(defineProps<Props>(), {
  title: undefined,
  subtitle: undefined,
  flush: false,
  scroll: false,
  class: "",
  bodyClass: "",
});
</script>

<template>
  <section
    class="card bg-base-100 border border-base-300 min-h-0 flex flex-col"
    :class="props.class"
  >
    <header
      v-if="title || $slots.actions"
      class="flex items-center gap-2.5 px-4 py-3 border-b border-base-300 shrink-0"
    >
      <div class="min-w-0 flex-1">
        <h2
          v-if="title"
          class="text-xs font-semibold uppercase tracking-wider text-base-content/70 truncate"
        >
          {{ title }}
        </h2>
        <p v-if="subtitle" class="text-[11px] text-base-content/40 truncate mt-0.5">
          {{ subtitle }}
        </p>
      </div>
      <div v-if="$slots.actions" class="flex items-center gap-1.5 shrink-0">
        <slot name="actions" />
      </div>
    </header>

    <div
      class="min-h-0 flex-1"
      :class="[flush ? '' : 'p-4', scroll ? 'overflow-auto' : '', props.bodyClass]"
    >
      <slot />
    </div>

    <footer v-if="$slots.footer" class="border-t border-base-300 px-4 py-2 shrink-0">
      <slot name="footer" />
    </footer>
  </section>
</template>
