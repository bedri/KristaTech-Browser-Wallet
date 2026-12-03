<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  X
} from 'lucide-vue-next';
import { satoshisToKrista } from '@kristatech/sdk';
import { translateExtUi, type ExtUiKey } from '../core/i18n.ts';
import type { ExtUiState, PendingApprovalRequest } from '../core/types.ts';
import BrandMark from './components/BrandMark.vue';
import { formatSatPerByte, shortenMiddle, splitKristaBalance } from './formatBalance.ts';
import { applyThemeMeta, sendExtMessage } from './rpcClient.ts';

const state = ref<ExtUiState | null>(null);
const unlockPassword = ref('');
const showPassword = ref(false);
const errorMsg = ref('');
const busy = ref(false);
const copiedKey = ref('');

const urlParams = new URLSearchParams(window.location.search);
const requestedId = urlParams.get('id');

const targetApproval = computed<PendingApprovalRequest | null>(() => {
  const list = state.value?.pendingApprovals ?? [];
  if (!list.length) return null;
  if (requestedId) {
    return list.find((r) => r.id === requestedId) ?? null;
  }
  return list[0] ?? null;
});

const lang = computed(() => state.value?.locale ?? 'en');
const t = (k: ExtUiKey, vars?: Record<string, string | number>) =>
  translateExtUi(lang.value, k, vars);

const needsUnlock = computed(() => {
  if (!state.value || !targetApproval.value) return false;
  if (targetApproval.value.method === 'krista_requestAccounts') return false;
  return !state.value.isUnlocked;
});

const asString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

const asNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const getAddressBadge = (addr: string): 'TAPROOT' | 'SEGWIT' | 'P2PKH' | null => {
  const lower = addr.toLowerCase();
  if (lower.startsWith('kt1p') || lower.startsWith('tk1p') || lower.startsWith('ktrt1p')) {
    return 'TAPROOT';
  }
  if (lower.startsWith('kt1q') || lower.startsWith('tk1q') || lower.startsWith('ktrt1q')) {
    return 'SEGWIT';
  }
  if (
    addr.startsWith('KT') ||
    addr.startsWith('kt') ||
    addr.startsWith('7') ||
    addr.startsWith('8') ||
    lower.startsWith('m') ||
    lower.startsWith('n')
  ) {
    return 'P2PKH';
  }
  return null;
};

interface ParsedOutput {
  amountKrista: string;
  scriptType: string;
  address: string | null;
  isOwnChange: boolean;
  lockHeight: number | null;
}

const summary = computed(() => {
  const req = targetApproval.value;
  if (!req) return null;
  const ps = req.previewSummary ?? {};

  const recipient =
    asString(ps.to) ?? asString(ps.destinationAddress) ?? asString(ps.address);
  const signerAddress = asString(ps.signerAddress);
  const addresses = Array.isArray(ps.addresses)
    ? ps.addresses.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];

  let numericAmount: string | null = null;
  let amountLabel: string | null = null;
  if (ps.amountSatoshis !== undefined && ps.amountSatoshis !== null) {
    try {
      numericAmount = satoshisToKrista(BigInt(String(ps.amountSatoshis)));
    } catch {
      amountLabel = String(ps.amountSatoshis);
    }
  } else if (ps.amount !== undefined && ps.amount !== null) {
    const raw = String(ps.amount).trim();
    if (/^\d+(\.\d+)?$/.test(raw)) {
      numericAmount = raw;
    } else if (raw) {
      amountLabel = raw;
    }
  }

  let feeKrista: string | null = null;
  if (ps.feeSatoshis !== undefined && ps.feeSatoshis !== null) {
    try {
      feeKrista = satoshisToKrista(BigInt(String(ps.feeSatoshis)));
    } catch {
      feeKrista = null;
    }
  }

  let totalInputKrista: string | null = null;
  if (ps.totalInputSatoshis !== undefined && ps.totalInputSatoshis !== null) {
    try {
      totalInputKrista = satoshisToKrista(BigInt(String(ps.totalInputSatoshis)));
    } catch {
      totalInputKrista = null;
    }
  }

  const polLockHeight = asNumber(ps.polLockHeight) ?? asNumber(ps.lockHeight);
  const messageText = asString(ps.messagePreview) ?? asString(ps.message) ?? asString(ps.memo);
  const inputsCount = asNumber(ps.inputsCount);
  const psbtLocktime = asNumber(ps.locktime);
  const outputs: ParsedOutput[] = Array.isArray(ps.outputs)
    ? ps.outputs
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o) => ({
          amountKrista: String(o.amountKrista ?? '0'),
          scriptType: String(o.scriptType ?? 'unknown'),
          address: typeof o.address === 'string' ? o.address : null,
          isOwnChange: Boolean(o.isOwnChange),
          lockHeight: typeof o.lockHeight === 'number' ? o.lockHeight : null
        }))
    : [];

  const splitAmt = numericAmount ? splitKristaBalance(numericAmount) : null;

  return {
    recipient,
    recipientBadge: recipient ? getAddressBadge(recipient) : null,
    signerAddress,
    signerBadge: signerAddress ? getAddressBadge(signerAddress) : null,
    addresses,
    splitAmt,
    amountLabel,
    feeKrista,
    totalInputKrista,
    psbtLocktime,
    absurdFeeWarning: Boolean(ps.absurdFeeWarning),
    polLockHeight,
    messageText,
    inputsCount,
    outputs,
    opReturnWarn: Boolean(ps.opReturn1000xWarning),
    jsonKeysCount: Object.keys(ps).length
  };
});

const approveLabel = computed(() => {
  if (!targetApproval.value) return t('approveBtn');
  if (lang.value === 'en' && targetApproval.value.method !== 'krista_requestAccounts') {
    return 'Approve & Sign';
  }
  return t('approveBtn');
});

const copyValue = async (key: string, text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 1500);
  } catch {}
};

const refresh = async () => {
  const next = await sendExtMessage<ExtUiState>('EXT_GET_STATE');
  state.value = next;
  applyThemeMeta(next.theme);
  document.documentElement.lang = next.locale;
};

const resolve = async (approved: boolean) => {
  if (!targetApproval.value) return;
  errorMsg.value = '';
  busy.value = true;
  try {
    await sendExtMessage('EXT_RESOLVE_APPROVAL', {
      id: targetApproval.value.id,
      approved,
      password: unlockPassword.value || undefined
    });
    const refreshed = await sendExtMessage<ExtUiState>('EXT_GET_STATE');
    state.value = refreshed;
    if (refreshed.pendingApprovals.length === 0) {
      window.close();
    } else {
      unlockPassword.value = '';
      showPassword.value = false;
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
};

onMounted(() => {
  void refresh();
});

onBeforeUnmount(() => {
  unlockPassword.value = '';
  showPassword.value = false;
});
</script>

<template>
  <div class="flex h-dvh w-full flex-col overflow-hidden bg-[var(--surface-page)] text-[var(--text-main)]">
    <!-- Top Obsidian Vault Header -->
    <header class="vault-chrome-bar z-20 flex shrink-0 items-center justify-between border-b border-[var(--border-card)] px-4 py-3">
      <div class="flex min-w-0 items-center gap-2.5">
        <BrandMark size="sm" />
        <div class="min-w-0">
          <h1 class="truncate text-xs font-extrabold tracking-wider text-[var(--text-main)] uppercase">
            Signature Request
          </h1>
          <p class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
            <span
              class="inline-block h-1.5 w-1.5 rounded-full"
              :class="state?.snapshot ? 'bg-[var(--status-ok)]' : 'bg-[var(--status-warn)]'"
              aria-hidden="true"
            />
            <span v-if="state?.snapshot">
              SPV #{{ state.snapshot.tipHeight.toLocaleString() }}
            </span>
            <span v-else>{{ t('approvalTitle') }}</span>
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <span
          v-if="state?.profile?.network"
          class="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[var(--accent)] uppercase"
        >
          {{ state.profile.network }}
        </span>
        <button
          v-if="targetApproval"
          type="button"
          :aria-label="t('rejectBtn')"
          class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-card)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-main)]"
          @click="resolve(false)"
        >
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </header>

    <!-- Main Scrollable Body -->
    <main class="vault-scroll flex-1 overflow-y-auto px-3.5 py-3">
      <div v-if="targetApproval && summary" class="mx-auto max-w-md space-y-2.5">
        <!-- Verified dApp Origin Card -->
        <section class="card-surface p-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]">
                <ShieldCheck class="h-4 w-4" aria-hidden="true" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-1">
                  <span class="text-[11px] font-bold text-[var(--text-main)]">
                    {{ t('approvalOrigin') }}
                  </span>
                  <CheckCircle2 class="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" aria-hidden="true" />
                </div>
                <p
                  class="truncate font-mono text-[11px] font-medium text-[var(--text-muted)]"
                  :title="targetApproval.origin"
                >
                  {{ targetApproval.origin }}
                </p>
              </div>
            </div>
            <span class="shrink-0 rounded-md border border-[var(--border-card)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
              {{ targetApproval.method }}
            </span>
          </div>
        </section>

        <!-- Structured Summary Card -->
        <section class="card-surface divide-y divide-[var(--border-card)] p-3.5">
          <!-- Amount Hero (when transfer amount exists) -->
          <div v-if="summary.splitAmt || summary.amountLabel" class="pb-3 text-center">
            <p class="text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Total Transfer Amount
            </p>
            <div v-if="summary.splitAmt" class="mt-1 flex items-baseline justify-center gap-1 font-mono tabular-nums">
              <span class="text-2xl font-extrabold tracking-tight text-[var(--text-main)]">
                {{ summary.splitAmt.whole }}
              </span>
              <span class="text-sm font-semibold text-[var(--text-muted)]">
                {{ summary.splitAmt.fraction }}
              </span>
              <span class="ml-1 self-center rounded-md border border-[color-mix(in_oklab,var(--brand-coral)_35%,transparent)] bg-[color-mix(in_oklab,var(--brand-coral)_14%,transparent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-coral)]">
                KRISTA
              </span>
            </div>
            <p v-else class="mt-1 font-mono text-sm font-bold text-[var(--text-main)]">
              {{ summary.amountLabel }}
            </p>
          </div>

          <!-- Recipient Address Row -->
          <div v-if="summary.recipient" class="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-xs">
            <span class="font-medium text-[var(--text-muted)]">{{ t('recipient') }}</span>
            <div class="flex min-w-0 items-center gap-1.5">
              <span
                class="truncate rounded-md border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-main)]"
                :title="summary.recipient"
              >
                {{ shortenMiddle(summary.recipient, 8, 6) }}
              </span>
              <span
                v-if="summary.recipientBadge"
                class="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase"
                :class="
                  summary.recipientBadge === 'TAPROOT'
                    ? 'border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                    : 'border border-[var(--border-card)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                "
              >
                {{ summary.recipientBadge }}
              </span>
              <button
                type="button"
                :aria-label="t('copy')"
                class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-card)] hover:text-[var(--text-main)]"
                @click="copyValue('recipient', summary.recipient)"
              >
                <Check v-if="copiedKey === 'recipient'" class="h-3.5 w-3.5 text-[var(--status-ok)]" aria-hidden="true" />
                <Copy v-else class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <!-- Signer Address Row (for krista_signMessage) -->
          <div v-if="summary.signerAddress" class="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-xs">
            <span class="font-medium text-[var(--text-muted)]">Signer</span>
            <div class="flex items-center gap-1.5">
              <span
                class="rounded-md border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-main)]"
                :title="summary.signerAddress"
              >
                {{ shortenMiddle(summary.signerAddress, 8, 6) }}
              </span>
              <span
                v-if="summary.signerBadge"
                class="rounded border border-[var(--border-card)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--accent)]"
              >
                {{ summary.signerBadge }}
              </span>
            </div>
          </div>

          <!-- Connected Addresses (for krista_requestAccounts) -->
          <div v-if="summary.addresses.length > 0" class="space-y-1.5 py-2.5 first:pt-0 last:pb-0 text-xs">
            <p class="font-medium text-[var(--text-muted)]">Shared Accounts</p>
            <div
              v-for="addr in summary.addresses"
              :key="addr"
              class="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2.5 py-1.5"
            >
              <span class="truncate font-mono text-[11px] font-semibold text-[var(--text-main)]" :title="addr">
                {{ shortenMiddle(addr, 10, 8) }}
              </span>
              <span
                v-if="getAddressBadge(addr)"
                class="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                :class="
                  getAddressBadge(addr) === 'TAPROOT'
                    ? 'border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                    : 'border border-[var(--border-card)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                "
              >
                {{ getAddressBadge(addr) }}
              </span>
            </div>
          </div>

          <!-- Network Fee Row -->
          <div
            v-if="summary.feeKrista || (targetApproval.method === 'krista_sendTransaction' && state?.snapshot)"
            class="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-xs"
          >
            <span class="font-medium text-[var(--text-muted)]">Estimated Network Fee</span>
            <div class="text-right font-mono">
              <p v-if="summary.feeKrista" class="font-semibold text-[var(--text-main)]">
                {{ summary.feeKrista }} KRISTA
              </p>
              <p v-if="state?.snapshot?.feeStandardSatPerKb" class="text-[10px] font-semibold text-[var(--accent)]">
                {{ t('feeStandard') }} ({{ formatSatPerByte(state.snapshot.feeStandardSatPerKb) }} sat/vB)
              </p>
            </div>
          </div>

          <!-- PoL Lock Row -->
          <div
            v-if="summary.polLockHeight !== null || targetApproval.method === 'krista_sendTransaction'"
            class="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-xs"
          >
            <span class="font-medium text-[var(--text-muted)]">Proof-of-Lock (PoL)</span>
            <div v-if="summary.polLockHeight !== null" class="flex items-center gap-1.5">
              <span class="inline-flex items-center gap-1 rounded-md border border-[color-mix(in_oklab,var(--status-warn)_35%,transparent)] bg-[var(--status-warn-bg)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--status-warn)]">
                Block #{{ summary.polLockHeight.toLocaleString() }}
              </span>
            </div>
            <div v-else class="flex items-center gap-1.5 font-mono text-[11px]">
              <span class="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)]" aria-hidden="true" />
              <span class="font-semibold text-[var(--text-secondary)]">None</span>
              <span class="text-[10px] text-[var(--text-muted)]">(Direct Spend UTXO)</span>
            </div>
          </div>

          <!-- Message / Memo Preview -->
          <div v-if="summary.messageText" class="space-y-1.5 py-2.5 first:pt-0 last:pb-0 text-xs">
            <span class="block font-medium text-[var(--text-muted)]">
              {{ targetApproval.method === 'krista_signMessage' ? 'Message to Sign' : t('opReturnLabel') }}
            </span>
            <p class="max-h-28 overflow-y-auto break-words rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-main)]">
              {{ summary.messageText }}
            </p>
          </div>

          <!-- PSBT Summary Rows -->
          <div v-if="targetApproval.method === 'krista_signPsbt'" class="space-y-2 py-2.5 first:pt-0 last:pb-0 text-xs">
            <div class="flex items-center justify-between">
              <span class="font-medium text-[var(--text-muted)]">PSBT Inputs</span>
              <span class="font-mono font-bold text-[var(--text-main)]">
                {{ summary.inputsCount ?? 0 }}
                <template v-if="summary.totalInputKrista">
                  ({{ summary.totalInputKrista }} KRISTA)
                </template>
              </span>
            </div>
            <div v-if="summary.feeKrista" class="flex items-center justify-between">
              <span class="font-medium text-[var(--text-muted)]">Miner Fee</span>
              <span
                class="font-mono font-bold"
                :class="summary.absurdFeeWarning ? 'text-[var(--status-danger)]' : 'text-[var(--text-main)]'"
              >
                {{ summary.feeKrista }} KRISTA
              </span>
            </div>
            <div v-if="summary.psbtLocktime && summary.psbtLocktime > 0" class="flex items-center justify-between">
              <span class="font-medium text-[var(--text-muted)]">TX Locktime</span>
              <span class="font-mono font-semibold text-[var(--status-warn)]">
                #{{ summary.psbtLocktime.toLocaleString() }}
              </span>
            </div>
            <div v-if="summary.outputs.length" class="space-y-1.5">
              <span class="block font-medium text-[var(--text-muted)]">Outputs ({{ summary.outputs.length }})</span>
              <div
                v-for="(out, idx) in summary.outputs"
                :key="idx"
                class="space-y-1 rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2.5 py-1.5 font-mono text-[11px]"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-[var(--text-main)]">{{ out.amountKrista }} KRISTA</span>
                  <div class="flex items-center gap-1">
                    <span
                      v-if="out.isOwnChange"
                      class="rounded border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--status-ok)] uppercase"
                    >
                      Your Change
                    </span>
                    <span class="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--accent)]">
                      {{ out.scriptType }}
                    </span>
                  </div>
                </div>
                <div v-if="out.address" class="break-all text-[10px] text-[var(--text-muted)]">
                  → {{ out.address }}
                </div>
                <div v-if="out.lockHeight" class="text-[10px] font-semibold text-[var(--status-warn)]">
                  PoL Lock #{{ out.lockHeight.toLocaleString() }}
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- High Miner Fee Alert -->
        <section v-if="summary.absurdFeeWarning" class="security-alert-banner flex items-start gap-2.5 p-3">
          <div class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_oklab,var(--status-danger)_45%,transparent)] bg-[var(--status-danger-bg)] text-[var(--status-danger)]">
            <AlertTriangle class="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <div class="space-y-0.5 text-[11px] leading-snug">
            <p class="font-bold text-[var(--status-danger)]">Abnormally High PSBT Fee</p>
            <p class="font-mono text-[10px] text-[var(--text-secondary)]">
              Fee {{ summary.feeKrista }} KRISTA exceeds normal safety thresholds. Verify carefully before signing.
            </p>
          </div>
        </section>

        <!-- Prominent Amber/Coral OP_RETURN Security Banner -->
        <section v-if="summary.opReturnWarn" class="security-alert-banner flex items-start gap-2.5 p-3">
          <div class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_oklab,var(--brand-coral)_45%,transparent)] bg-[color-mix(in_oklab,var(--brand-coral)_18%,transparent)] text-[var(--accent-coral)]">
            <AlertTriangle class="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <div class="space-y-0.5 text-[11px] leading-snug">
            <p class="font-bold text-[var(--accent-coral)]">OP_RETURN Memo Detected</p>
            <p class="font-mono text-[10px] text-[var(--text-secondary)]">
              {{ t('opReturnWarn') }}
            </p>
          </div>
        </section>

        <!-- Collapsible Technical Payload (JSON) Accordion -->
        <details class="group card-surface overflow-hidden">
          <summary class="flex cursor-pointer select-none items-center justify-between px-3 py-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)]">
            <span class="flex items-center gap-1.5 font-mono text-[11px] font-semibold">
              <ChevronRight
                class="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform group-open:rotate-90"
                aria-hidden="true"
              />
              <span>Technical Payload (JSON)</span>
            </span>
            <span class="font-mono text-[10px] text-[var(--text-muted)]">
              <template v-if="summary.inputsCount !== null">
                {{ summary.inputsCount }} Inputs · {{ summary.outputs.length }} Outputs
              </template>
              <template v-else>
                {{ summary.jsonKeysCount }} fields
              </template>
            </span>
          </summary>
          <div class="vault-scroll max-h-44 overflow-auto border-t border-[var(--border-card)] bg-[var(--surface-subtle)] p-2.5">
            <pre class="whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-[var(--text-secondary)]">{{
              JSON.stringify(targetApproval.previewSummary, null, 2)
            }}</pre>
          </div>
        </details>

        <!-- Vault Password Unlock Input (when locked for signing/sending) -->
        <section v-if="needsUnlock" class="card-surface space-y-1.5 p-3">
          <div class="flex items-center justify-between">
            <label for="appr-pw" class="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
              <Lock class="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>{{ t('password') }}</span>
            </label>
            <span class="font-mono text-[10px] text-[var(--text-muted)]">Required to sign</span>
          </div>
          <div class="relative">
            <input
              id="appr-pw"
              v-model="unlockPassword"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              :placeholder="t('password')"
              class="ext-input pr-10 font-mono text-xs"
            />
            <button
              type="button"
              :aria-pressed="showPassword"
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:text-[var(--text-main)]"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" class="h-4 w-4" aria-hidden="true" />
              <Eye v-else class="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>

        <!-- Error Banner -->
        <div
          v-if="errorMsg"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-[color-mix(in_oklab,var(--status-danger)_40%,transparent)] bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{{ errorMsg }}</span>
        </div>
      </div>

      <!-- Empty Fallback -->
      <div v-else class="mx-auto mt-8 max-w-md">
        <div class="card-surface space-y-2 p-6 text-center">
          <div class="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[var(--accent)]">
            <ShieldCheck class="h-5 w-5" aria-hidden="true" />
          </div>
          <p class="text-sm font-bold text-[var(--text-main)]">No Pending Requests</p>
          <p class="text-xs text-[var(--text-muted)]">
            No pending website approval requests.
          </p>
        </div>
      </div>
    </main>

    <!-- Pinned Bottom Action Bar -->
    <footer
      v-if="targetApproval"
      class="vault-chrome-bar z-20 grid shrink-0 grid-cols-2 gap-2.5 border-t border-[var(--border-card)] px-3.5 py-3"
    >
      <button
        type="button"
        autofocus
        :disabled="busy"
        class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--text-main)] disabled:opacity-50"
        @click="resolve(false)"
      >
        <X class="h-4 w-4" aria-hidden="true" />
        <span>{{ t('rejectBtn') }}</span>
      </button>

      <button
        type="button"
        :disabled="busy || (needsUnlock && !unlockPassword)"
        class="btn-cobalt flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50"
        @click="resolve(true)"
      >
        <ShieldCheck class="h-4 w-4" aria-hidden="true" />
        <span>{{ approveLabel }}</span>
      </button>
    </footer>
  </div>
</template>
