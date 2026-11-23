<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { BookOpen, HelpCircle, X } from 'lucide-vue-next';
import {
  getCategoryLabel,
  getLocalizedGlossaryTerm,
  type GlossaryLanguage,
  type GlossaryTermId
} from '@kristatech/sdk';

const props = defineProps<{
  termId: GlossaryTermId;
  lang: GlossaryLanguage;
  closeLabel: string;
}>();

const dialogRef = ref<HTMLDialogElement | null>(null);
const uid = useId();
const titleId = `ext-term-${props.termId}-${uid}`;

const term = computed(() => getLocalizedGlossaryTerm(props.termId, props.lang));
const category = computed(() =>
  term.value ? getCategoryLabel(term.value.category, props.lang) : ''
);

let pressedOut = false;
const isOutside = (e: PointerEvent, d: HTMLDialogElement) => {
  const r = d.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};
const onDown = (e: PointerEvent) => {
  if (dialogRef.value?.open) pressedOut = isOutside(e, dialogRef.value);
};
const onUp = (e: PointerEvent) => {
  if (dialogRef.value?.open && pressedOut && isOutside(e, dialogRef.value)) dialogRef.value.close();
  pressedOut = false;
};

onMounted(() => {
  if (!dialogRef.value || 'closedBy' in HTMLDialogElement.prototype) return;
  dialogRef.value.addEventListener('pointerdown', onDown);
  dialogRef.value.addEventListener('pointerup', onUp);
});

onBeforeUnmount(() => {
  if (!dialogRef.value || 'closedBy' in HTMLDialogElement.prototype) return;
  dialogRef.value.removeEventListener('pointerdown', onDown);
  dialogRef.value.removeEventListener('pointerup', onUp);
});

const onClose = () => {
  if (dialogRef.value) dialogRef.value.returnValue = '';
};
</script>

<template>
  <span class="inline-flex items-center">
    <button
      type="button"
      class="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border-card)] bg-[var(--surface-elevated)] text-[var(--accent)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-main)]"
      :aria-label="term?.plainTitle || termId"
      @click="dialogRef?.showModal()"
    >
      <HelpCircle class="h-3 w-3" aria-hidden="true" />
    </button>

    <dialog ref="dialogRef" closedby="any" :aria-labelledby="titleId" @close="onClose">
      <div v-if="term" class="space-y-3">
        <div class="flex items-start justify-between gap-2.5 border-b border-[var(--border-card)] pb-2.5">
          <div class="min-w-0">
            <p class="inline-flex items-center gap-1 rounded-md border border-[var(--border-card)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
              <BookOpen class="h-3 w-3" aria-hidden="true" />
              <span>{{ category }} · {{ term.technicalTerm }}</span>
            </p>
            <h2 :id="titleId" class="mt-1.5 text-base font-extrabold tracking-tight text-[var(--text-main)]">
              {{ term.plainTitle }}
            </h2>
          </div>
          <button
            type="button"
            autofocus
            :aria-label="closeLabel"
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-main)]"
            @click="dialogRef?.close('ok')"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p class="text-xs font-semibold leading-relaxed text-[var(--text-main)]">
          {{ term.oneLiner }}
        </p>

        <p class="text-xs leading-relaxed text-[var(--text-secondary)]">
          {{ term.detail }}
        </p>

        <div class="card-subtle p-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
          {{ term.example }}
        </div>
      </div>
    </dialog>
  </span>
</template>
