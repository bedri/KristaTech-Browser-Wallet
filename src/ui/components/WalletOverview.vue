<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap
} from 'lucide-vue-next';
import { satoshisToKrista, type GlossaryLanguage } from '@kristatech/sdk';
import { translateExtUi, type ExtUiKey } from '../../core/i18n.ts';
import type { ExtUiState } from '../../core/types.ts';
import { extractHostFromUrl, formatSatPerByte, shortenMiddle, splitKristaBalance } from '../formatBalance.ts';
import TermDialog from './TermDialog.vue';

const props = defineProps<{
  state: ExtUiState;
  syncing: boolean;
  spvBusy: string;
  lang: GlossaryLanguage;
  balanceMasked: boolean;
}>();

const emit = defineEmits<{
  toggleMask: [];
  navigate: [tab: 'send' | 'receive' | 'activity'];
  sync: [];
  verifySpv: [txid: string];
}>();

const t = (k: ExtUiKey, vars?: Record<string, string | number>) =>
  translateExtUi(props.lang, k, vars);

const fmtSats = (s?: string) => satoshisToKrista(BigInt(s || '0'));

const primaryAddress = computed(
  () =>
    props.state.profile?.publicAddresses.p2pkh[0] ??
    props.state.profile?.publicAddresses.taproot[0] ??
    ''
);

const splitSpendable = computed(() =>
  splitKristaBalance(fmtSats(props.state.snapshot?.spendableSatoshis))
);

const electrumHost = computed(() =>
  extractHostFromUrl(props.state.profile?.endpoints.electrumUrls[0])
);

const feeSatVb = computed(() =>
  formatSatPerByte(props.state.snapshot?.feeStandardSatPerKb)
);

const recentHistory = computed(() => (props.state.snapshot?.history ?? []).slice(0, 4));
const totalHistoryCount = computed(() => props.state.snapshot?.history.length ?? 0);

const copiedAddr = ref(false);
const copyPrimaryAddress = async () => {
  if (!primaryAddress.value) return;
  try {
    await navigator.clipboard.writeText(primaryAddress.value);
    copiedAddr.value = true;
    setTimeout(() => {
      copiedAddr.value = false;
    }, 1500);
  } catch {}
};

const txTitle = (txType?: string) => {
  if (txType === 'coinbase') return 'Coinbase Reward';
  if (txType === 'coinstake') return 'PoL / Staking';
  return 'KRISTA Transfer';
};
</script>

<template>
  <div class="space-y-3">
    <!-- Vault Hero Portfolio Card -->
    <section class="vault-hero p-4 text-center">
      <!-- Top Row: Address Chip + Balance Mask Toggle -->
      <div class="flex items-center justify-between gap-2">
        <div class="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px]">
          <span class="truncate font-semibold text-[var(--text-secondary)]">
            {{ state.profile?.label || 'Vault 01' }}
          </span>
          <span v-if="primaryAddress" class="text-[var(--text-muted)]" aria-hidden="true">·</span>
          <span v-if="primaryAddress" class="font-mono text-[10px] font-medium text-[var(--accent)]">
            {{ shortenMiddle(primaryAddress, 6, 4) }}
          </span>
          <button
            v-if="primaryAddress"
            type="button"
            :aria-label="t('copy')"
            class="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:text-[var(--text-main)]"
            @click="copyPrimaryAddress"
          >
            <Check v-if="copiedAddr" class="h-3 w-3 text-[var(--status-ok)]" aria-hidden="true" />
            <Copy v-else class="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          :aria-pressed="balanceMasked"
          :aria-label="balanceMasked ? 'Show balance' : 'Hide balance'"
          class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-main)]"
          @click="emit('toggleMask')"
        >
          <EyeOff v-if="balanceMasked" class="h-3.5 w-3.5" aria-hidden="true" />
          <Eye v-else class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <!-- Spendable Label + Term Help -->
      <div class="mt-3 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
        <span>{{ t('spendable') }}</span>
        <TermDialog term-id="utxo" :lang="lang" :close-label="t('close')" />
      </div>

      <!-- Split Hero Balance -->
      <div class="mt-1 flex flex-wrap items-baseline justify-center gap-1 font-mono tabular-nums leading-none">
        <span class="text-[31px] font-extrabold tracking-tight text-[var(--text-main)]">
          {{ balanceMasked ? '•••••' : splitSpendable.whole }}
        </span>
        <span class="text-base font-semibold text-[var(--text-muted)]">
          {{ balanceMasked ? '.••••••••' : splitSpendable.fraction }}
        </span>
        <span class="ml-1 self-center rounded-md border border-[color-mix(in_oklab,var(--brand-coral)_35%,transparent)] bg-[color-mix(in_oklab,var(--brand-coral)_14%,transparent)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--accent-coral)]">
          KRISTA
        </span>
      </div>

      <!-- Compact Protected Balances Strip -->
      <div class="mt-3 flex flex-wrap items-center justify-center gap-1.5 font-mono text-[10px]">
        <div class="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_oklab,var(--status-warn)_28%,transparent)] bg-[var(--status-warn-bg)] px-2 py-0.5 text-[var(--status-warn)]">
          <Lock class="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          <span>PoL:</span>
          <strong class="font-bold text-[var(--text-main)] tabular-nums">
            {{ balanceMasked ? '•••' : fmtSats(state.snapshot?.lockedSatoshis) }}
          </strong>
          <TermDialog term-id="pol" :lang="lang" :close-label="t('close')" />
        </div>

        <div class="inline-flex items-center gap-1 rounded-full border border-[var(--border-card)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[var(--accent)]">
          <span class="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
          <span>{{ t('pending') }}:</span>
          <strong class="font-bold text-[var(--text-main)] tabular-nums">
            {{ balanceMasked ? '•••' : fmtSats(state.snapshot?.unconfirmedSatoshis) }}
          </strong>
          <TermDialog term-id="spv" :lang="lang" :close-label="t('close')" />
        </div>

        <div class="inline-flex items-center gap-1 rounded-full border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[var(--text-muted)]">
          <Clock class="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          <span>{{ t('immature') }}:</span>
          <strong class="font-bold text-[var(--text-main)] tabular-nums">
            {{ balanceMasked ? '•••' : fmtSats(state.snapshot?.immatureSatoshis) }}
          </strong>
          <TermDialog term-id="immature" :lang="lang" :close-label="t('close')" />
        </div>
      </div>

      <!-- Circular Primary Actions -->
      <div
        class="mx-auto mt-4 grid max-w-xs gap-2"
        :class="state.isWatchOnly ? 'grid-cols-2' : 'grid-cols-3'"
      >
        <button
          v-if="!state.isWatchOnly"
          type="button"
          class="group flex flex-col items-center gap-1.5"
          @click="emit('navigate', 'send')"
        >
          <span class="btn-cobalt flex h-11 w-11 items-center justify-center rounded-full">
            <ArrowUpRight class="h-5 w-5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
          </span>
          <span class="text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-main)]">
            {{ t('send') }}
          </span>
        </button>

        <button
          type="button"
          class="group flex flex-col items-center gap-1.5"
          @click="emit('navigate', 'receive')"
        >
          <span class="flex h-11 w-11 items-center justify-center rounded-full border border-[color-mix(in_oklab,var(--brand-coral)_40%,transparent)] bg-[var(--surface-elevated)] text-[var(--accent-coral)] shadow-sm transition-all group-hover:scale-105 group-hover:border-[var(--brand-coral)]">
            <ArrowDownLeft class="h-5 w-5 transition-transform group-hover:translate-y-0.5" aria-hidden="true" />
          </span>
          <span class="text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-main)]">
            {{ t('receive') }}
          </span>
        </button>

        <button
          type="button"
          :disabled="syncing"
          class="group flex flex-col items-center gap-1.5 disabled:opacity-70"
          @click="emit('sync')"
        >
          <span class="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--accent)] shadow-sm transition-all group-hover:scale-105 group-hover:border-[var(--accent)]">
            <RefreshCw
              class="h-4.5 w-4.5 transition-transform"
              :class="syncing ? 'animate-spin' : 'group-hover:rotate-45'"
              aria-hidden="true"
            />
          </span>
          <span class="text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-main)]">
            {{ syncing ? 'Syncing…' : 'SPV Sync' }}
          </span>
        </button>
      </div>
    </section>

    <!-- Live Electrum Endpoint + Real Fee Rate Micro-Banner -->
    <div class="card-surface flex items-center justify-between gap-2 px-3 py-2 text-[10px]">
      <div class="flex min-w-0 items-center gap-1.5">
        <span
          class="h-1.5 w-1.5 shrink-0 rounded-full"
          :class="state.snapshot ? 'bg-[var(--status-ok)]' : 'bg-[var(--status-warn)]'"
          aria-hidden="true"
        />
        <Zap class="h-3 w-3 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span class="truncate font-mono font-medium text-[var(--text-secondary)]" :title="electrumHost">
          {{ electrumHost }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1 font-mono text-[var(--text-muted)]">
        <Activity class="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
        <span class="font-bold text-[var(--status-warn)] tabular-nums">{{ feeSatVb }}</span>
        <span>sat/vB</span>
        <span class="hidden sm:inline text-[var(--accent)]">· {{ t('feeStandard') }}</span>
      </div>
    </div>

    <!-- Compact Recent Activity Feed -->
    <section class="space-y-2">
      <div class="flex items-center justify-between px-0.5">
        <div class="flex items-center gap-1.5">
          <h2 class="text-xs font-bold tracking-tight text-[var(--text-main)]">
            {{ t('history') }}
          </h2>
          <span class="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)]">
            {{ totalHistoryCount }}
          </span>
        </div>

        <button
          type="button"
          class="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--accent)] transition-colors hover:text-[var(--text-main)]"
          @click="emit('navigate', 'activity')"
        >
          <span>View All</span>
          <ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div v-if="recentHistory.length === 0" class="card-subtle p-4 text-center text-xs text-[var(--text-muted)]">
        No transactions synced yet. Use SPV Sync or Receive to monitor activity.
      </div>

      <ul v-else class="space-y-1.5">
        <li
          v-for="h in recentHistory"
          :key="h.txid"
          class="card-surface flex items-center justify-between gap-2.5 px-2.5 py-2 transition-colors hover:border-[var(--border-strong)]"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <div
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
              :class="
                h.txType === 'coinbase' || h.txType === 'coinstake'
                  ? 'border-[color-mix(in_oklab,var(--status-ok)_30%,transparent)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                  : h.confirmations === 0
                    ? 'border-[color-mix(in_oklab,var(--status-warn)_30%,transparent)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
                    : 'border-[var(--border-card)] bg-[var(--surface-elevated)] text-[var(--accent)]'
              "
            >
              <Coins v-if="h.txType === 'coinbase' || h.txType === 'coinstake'" class="h-4 w-4" aria-hidden="true" />
              <Clock v-else-if="h.confirmations === 0" class="h-4 w-4" aria-hidden="true" />
              <Activity v-else class="h-4 w-4" aria-hidden="true" />
            </div>

            <div class="min-w-0">
              <p class="truncate text-xs font-bold text-[var(--text-main)]">
                {{ txTitle(h.txType) }}
              </p>
              <p class="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                <span class="truncate">{{ shortenMiddle(h.txid, 7, 5) }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ h.height ? `#${h.height.toLocaleString()}` : 'Mempool' }}</span>
              </p>
            </div>
          </div>

          <div class="flex shrink-0 flex-col items-end gap-1">
            <span class="font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
              {{ h.confirmations > 0 ? `${h.confirmations} conf` : 'Mempool' }}
            </span>

            <span
              v-if="state.spvResults[h.txid]?.verified"
              class="inline-flex items-center gap-0.5 rounded border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--status-ok)]"
            >
              <ShieldCheck class="h-2.5 w-2.5" aria-hidden="true" />
              <span>SPV ✓</span>
            </span>
            <span
              v-else-if="state.spvResults[h.txid]"
              class="inline-flex items-center gap-0.5 rounded border border-[color-mix(in_oklab,var(--status-danger)_35%,transparent)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--status-danger)]"
            >
              <ShieldAlert class="h-2.5 w-2.5" aria-hidden="true" />
              <span>{{ t('spvFail') }}</span>
            </span>
            <button
              v-else-if="h.confirmations > 0"
              type="button"
              :disabled="spvBusy === h.txid"
              class="rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--accent)] transition-colors hover:bg-[var(--surface-card)] disabled:opacity-60"
              @click="emit('verifySpv', h.txid)"
            >
              {{ spvBusy === h.txid ? '...' : t('verifySpv') }}
            </button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
