<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookOpen, Search } from 'lucide-vue-next';
import type { GlossaryCategory, GlossaryLanguage } from '@kristatech/sdk';
import {
  getCategoryLabel,
  searchGlossary,
  translateExtUi,
  type ExtUiKey
} from '../../core/i18n.ts';

const props = defineProps<{
  lang: GlossaryLanguage;
}>();

const t = (k: ExtUiKey, vars?: Record<string, string | number>) =>
  translateExtUi(props.lang, k, vars);

const glQuery = ref('');
const glCategory = ref<GlossaryCategory | 'all'>('all');

const categories: ReadonlyArray<GlossaryCategory> = [
  'basics',
  'staking',
  'consensus',
  'security',
  'contracts',
  'mining',
  'masternodes'
];

const glossaryItems = computed(() => {
  const rows = searchGlossary(glQuery.value, props.lang);
  const filtered =
    glCategory.value === 'all' ? rows : rows.filter((r) => r.category === glCategory.value);
  return filtered.map((e) => ({
    id: e.id,
    technicalTerm: e.technicalTerm,
    categoryLabel: getCategoryLabel(e.category, props.lang),
    loc: e.translations[props.lang]
  }));
});
</script>

<template>
  <section class="space-y-3">
    <div class="card-surface space-y-2.5 p-3.5">
      <search>
        <label for="ext-gl-search" class="visually-hidden">{{ t('glossary') }}</label>
        <div class="relative">
          <Search
            class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            id="ext-gl-search"
            v-model="glQuery"
            type="search"
            :placeholder="t('searchGlossaryPlaceholder')"
            class="ext-input pl-8 text-xs"
          />
        </div>
      </search>

      <!-- Single-row scrollable category filters -->
      <div
        role="tablist"
        aria-label="Glossary categories"
        class="tablist-row gap-1 pb-0.5"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="glCategory === 'all'"
          class="tab-underline-btn"
          @click="glCategory = 'all'"
        >
          All
        </button>
        <button
          v-for="cat in categories"
          :key="cat"
          type="button"
          role="tab"
          :aria-selected="glCategory === cat"
          class="tab-underline-btn"
          @click="glCategory = cat"
        >
          {{ getCategoryLabel(cat, lang) }}
        </button>
      </div>
    </div>

    <div v-if="glossaryItems.length === 0" class="card-surface p-5 text-center text-xs text-[var(--text-muted)]">
      No glossary entries match "{{ glQuery }}".
    </div>

    <div v-else class="space-y-2">
      <article
        v-for="g in glossaryItems"
        :key="g.id"
        class="card-surface space-y-1.5 p-3.5"
      >
        <p class="inline-flex items-center gap-1 rounded-md border border-[var(--border-card)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
          <BookOpen class="h-3 w-3" aria-hidden="true" />
          <span>{{ g.categoryLabel }} · {{ g.technicalTerm }}</span>
        </p>
        <h3 class="text-sm font-extrabold tracking-tight text-[var(--text-main)]">
          {{ g.loc.plainTitle }}
        </h3>
        <p class="text-xs font-medium leading-relaxed text-[var(--text-secondary)]">
          {{ g.loc.oneLiner }}
        </p>
        <p class="text-[11px] leading-relaxed text-[var(--text-muted)]">
          {{ g.loc.detail }}
        </p>
        <p class="card-subtle p-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
          {{ g.loc.example }}
        </p>
      </article>
    </div>
  </section>
</template>
