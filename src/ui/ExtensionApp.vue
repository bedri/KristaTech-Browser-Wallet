<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from 'vue';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  Home,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  Wrench,
  X
} from 'lucide-vue-next';
import {
  formatPaymentUri,
  satoshisToKrista,
  type NetworkId
} from '@kristatech/sdk';
import {
  GLOSSARY_LANGUAGES,
  getSimpleScriptLabel,
  translateExtUi,
  type ExtUiKey
} from '../core/i18n.ts';
import type { ExtUiState, SpvVerificationRecord } from '../core/types.ts';
import { DEFAULT_EXT_ENDPOINTS } from '../core/controller.ts';
import BrandMark from './components/BrandMark.vue';
import TermDialog from './components/TermDialog.vue';
import WalletGlossary from './components/WalletGlossary.vue';
import WalletOverview from './components/WalletOverview.vue';
import WalletTools from './components/WalletTools.vue';
import { formatSatPerByte, shortenMiddle } from './formatBalance.ts';
import { applyThemeMeta, sendExtMessage } from './rpcClient.ts';

const props = defineProps<{
  surface: 'popup' | 'sidepanel';
}>();

type DockTab = 'overview' | 'send' | 'receive' | 'activity' | 'more';
type MoreSection = 'settings' | 'tools' | 'glossary';

const state = ref<ExtUiState | null>(null);
const tab = ref<DockTab>('overview');
const moreSection = ref<MoreSection>('settings');
const syncing = ref(false);
const errorBanner = ref('');
const toastMsg = ref('');
const balanceMasked = ref(false);

const lang = computed(() => state.value?.locale ?? 'en');
const t = (k: ExtUiKey, vars?: Record<string, string | number>) =>
  translateExtUi(lang.value, k, vars);

const networkLabel = computed(() => {
  const n = state.value?.profile?.network;
  if (n === 'testnet') return 'Testnet';
  if (n === 'regtest') return 'Regtest';
  return 'Mainnet';
});

const notify = (msg: string) => {
  toastMsg.value = msg;
  setTimeout(() => {
    if (toastMsg.value === msg) toastMsg.value = '';
  }, 4500);
};

// Track OS color scheme live for the 3-state Appearance control
const osPrefersDark = ref(false);
let colorSchemeMq: MediaQueryList | null = null;
const onColorSchemeChange = (e: MediaQueryListEvent) => {
  osPrefersDark.value = e.matches;
};

const loadState = async () => {
  const next = await sendExtMessage<ExtUiState>('EXT_GET_STATE');
  state.value = next;
  applyThemeMeta(next.theme);
  document.documentElement.lang = next.locale;
};

const syncNow = async () => {
  syncing.value = true;
  errorBanner.value = '';
  try {
    await sendExtMessage('EXT_SYNC_BALANCE');
    await loadState();
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err);
  } finally {
    syncing.value = false;
  }
};

const openSidePanel = async () => {
  try {
    const win = await chrome.windows.getCurrent();
    if (win.id !== undefined) {
      await chrome.sidePanel.open({ windowId: win.id });
      window.close();
    }
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err);
  }
};

const setLanguage = async (code: string) => {
  state.value = await sendExtMessage<ExtUiState>('EXT_UPDATE_SETTINGS', { locale: code });
  document.documentElement.lang = state.value.locale;
};

const setTheme = async (theme: 'system' | 'light' | 'dark') => {
  state.value = await sendExtMessage<ExtUiState>('EXT_UPDATE_SETTINGS', { theme });
  applyThemeMeta(theme);
};

// Keyboard navigation for single-row role="tablist" controls
const onTablistKeydown = <T extends string>(
  e: KeyboardEvent,
  items: readonly T[],
  current: T,
  onSelect: (next: T) => void
) => {
  const idx = items.indexOf(current);
  if (idx < 0 || items.length === 0) return;
  let nextIdx = idx;
  if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
  else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = items.length - 1;
  else return;

  e.preventDefault();
  const nextItem = items[nextIdx];
  if (nextItem === undefined) return;
  onSelect(nextItem);
  const tablist = e.currentTarget as HTMLElement | null;
  const buttons = tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  buttons?.[nextIdx]?.focus();
};

// ==================== Onboarding ====================
const obMode = ref<'create' | 'restore' | 'watch'>('create');
const obNetwork = ref<NetworkId>('mainnet');
const obName = ref('KRISTA Wallet');
const obWords = ref<12 | 24>(12);
const obPw = ref('');
const obPw2 = ref('');
const showObPw1 = ref(false);
const showObPw2 = ref(false);
const obErr = ref('');
const obBusy = ref(false);
const createdMnemonic = ref('');
const seedConfirmed = ref(false);
const createDialogRef = ref<HTMLDialogElement | null>(null);

const restoreSub = ref<'mnemonic' | 'key'>('mnemonic');
const restoreSeed = ref('');
const restoreKey = ref('');
const restoreBip38 = ref('');
const showRestoreKey = ref(false);
const watchInput = ref('');

const createdWordsList = computed(() =>
  createdMnemonic.value.trim().split(/\s+/).filter(Boolean)
);

const handleCreate = async () => {
  obErr.value = '';
  if (obPw.value.length < 8) {
    obErr.value = t('passwordRule');
    return;
  }
  if (obPw.value !== obPw2.value) {
    obErr.value = t('passwordMismatch');
    return;
  }
  obBusy.value = true;
  try {
    const res = await sendExtMessage<{ mnemonic: string; state: ExtUiState }>('EXT_CREATE_HD', {
      label: obName.value,
      password: obPw.value,
      network: obNetwork.value,
      wordCount: obWords.value
    });
    createdMnemonic.value = res.mnemonic;
    seedConfirmed.value = false;
    state.value = res.state;
    obPw.value = '';
    obPw2.value = '';
    showObPw1.value = false;
    showObPw2.value = false;
    createDialogRef.value?.showModal();
  } catch (err) {
    obErr.value = err instanceof Error ? err.message : String(err);
  } finally {
    obBusy.value = false;
  }
};

const closeSeedBackupModal = () => {
  if (!seedConfirmed.value) return;
  createdMnemonic.value = '';
  createDialogRef.value?.close('ok');
  void syncNow();
};

const handleRestore = async () => {
  obErr.value = '';
  if (obPw.value.length < 8) {
    obErr.value = t('passwordRule');
    return;
  }
  obBusy.value = true;
  try {
    if (restoreSub.value === 'mnemonic') {
      state.value = await sendExtMessage<ExtUiState>('EXT_RESTORE_MNEMONIC', {
        label: obName.value,
        mnemonic: restoreSeed.value,
        password: obPw.value,
        network: obNetwork.value
      });
    } else {
      state.value = await sendExtMessage<ExtUiState>('EXT_RESTORE_KEY', {
        label: obName.value,
        keyInput: restoreKey.value,
        bip38Passphrase: restoreBip38.value,
        password: obPw.value,
        network: obNetwork.value
      });
    }
    obPw.value = '';
    obPw2.value = '';
    restoreSeed.value = '';
    restoreKey.value = '';
    restoreBip38.value = '';
    showRestoreKey.value = false;
    void syncNow();
  } catch (err) {
    obErr.value = err instanceof Error ? err.message : String(err);
  } finally {
    obBusy.value = false;
  }
};

const handleWatchOnly = async () => {
  obErr.value = '';
  obBusy.value = true;
  try {
    state.value = await sendExtMessage<ExtUiState>('EXT_CREATE_WATCH_ONLY', {
      label: obName.value,
      input: watchInput.value,
      network: obNetwork.value
    });
    void syncNow();
  } catch (err) {
    obErr.value = err instanceof Error ? err.message : String(err);
  } finally {
    obBusy.value = false;
  }
};

// ==================== Unlock & Lock & Wipe ====================
const unlockPw = ref('');
const showUnlockPw = ref(false);
const unlockErr = ref('');
const unlockBusy = ref(false);
const wipeDialogRef = ref<HTMLDialogElement | null>(null);

const handleUnlock = async () => {
  unlockErr.value = '';
  unlockBusy.value = true;
  try {
    state.value = await sendExtMessage<ExtUiState>('EXT_UNLOCK', { password: unlockPw.value });
    unlockPw.value = '';
    showUnlockPw.value = false;
    void syncNow();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    unlockErr.value = /attempt|wait/i.test(msg) ? msg : t('wrongPassword');
  } finally {
    unlockBusy.value = false;
  }
};

const handleLock = async () => {
  state.value = await sendExtMessage<ExtUiState>('EXT_LOCK');
};

const onWipeClose = async () => {
  const rv = wipeDialogRef.value?.returnValue ?? '';
  if (wipeDialogRef.value) wipeDialogRef.value.returnValue = '';
  if (rv === 'wipe') {
    state.value = await sendExtMessage<ExtUiState>('EXT_WIPE');
  }
};

// ==================== Send Flow ====================
const sendTo = ref('');
const sendAmount = ref('');
const sendFeeTier = ref<'economy' | 'standard' | 'fast'>('standard');
const sendMemo = ref('');
const sendPolHeight = ref('');
const sendErr = ref('');
const sendBusy = ref(false);
const broadcastBusy = ref(false);
const sendConfirmRef = ref<HTMLDialogElement | null>(null);
const sendPreview = ref<{
  hex: string;
  txid: string;
  destinationAddress: string;
  amountSatoshis: string;
  feeSatoshis: string;
  changeSatoshis: string;
  size: number;
  opReturn1000xWarning: boolean;
  polLockHeight: number | null;
} | null>(null);

const reviewSend = async () => {
  sendErr.value = '';
  sendBusy.value = true;
  try {
    const lockH = sendPolHeight.value.trim()
      ? Number.parseInt(sendPolHeight.value.trim(), 10)
      : undefined;
    sendPreview.value = await sendExtMessage('EXT_PREPARE_SEND', {
      recipientInput: sendTo.value,
      amountStr: sendAmount.value,
      feeTier: sendFeeTier.value,
      opReturnMemo: sendMemo.value,
      lockHeight: lockH
    });
    sendConfirmRef.value?.showModal();
  } catch (err) {
    sendErr.value = err instanceof Error ? err.message : String(err);
  } finally {
    sendBusy.value = false;
  }
};

const broadcastSend = async () => {
  if (!sendPreview.value) return;
  sendErr.value = '';
  broadcastBusy.value = true;
  try {
    const res = await sendExtMessage<{ txid: string }>('EXT_BROADCAST_TX', {
      rawHex: sendPreview.value.hex
    });
    sendConfirmRef.value?.close('sent');
    sendPreview.value = null;
    sendTo.value = '';
    sendAmount.value = '';
    sendMemo.value = '';
    sendPolHeight.value = '';
    notify(`TXID: ${res.txid}`);
    tab.value = 'overview';
    void syncNow();
  } catch (err) {
    sendErr.value = err instanceof Error ? err.message : String(err);
    sendConfirmRef.value?.close('err');
  } finally {
    broadcastBusy.value = false;
  }
};

// ==================== Receive + QR ====================
const recvKind = ref<'p2pkh' | 'taproot'>('p2pkh');
const recvIdx = ref(0);
const recvAmount = ref('');
const qrUrl = ref('');
const copiedState = ref(false);

const recvList = computed(() =>
  recvKind.value === 'taproot'
    ? state.value?.profile?.publicAddresses.taproot ?? []
    : state.value?.profile?.publicAddresses.p2pkh ?? []
);
const recvAddr = computed(() => recvList.value[recvIdx.value] ?? recvList.value[0] ?? '');
const recvUri = computed(() =>
  recvAddr.value
    ? formatPaymentUri({ address: recvAddr.value, amount: recvAmount.value.trim() || undefined })
    : ''
);

watchEffect(async () => {
  if (!recvUri.value) {
    qrUrl.value = '';
    return;
  }
  try {
    qrUrl.value = await QRCode.toDataURL(recvUri.value, {
      margin: 2,
      width: 184,
      color: { dark: '#0F172A', light: '#FFFFFF' }
    });
  } catch {
    qrUrl.value = '';
  }
});

const copyText = async (txt: string) => {
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    copiedState.value = true;
    setTimeout(() => {
      copiedState.value = false;
    }, 1500);
  } catch {}
};

const nextAddress = async () => {
  state.value = await sendExtMessage<ExtUiState>('EXT_ADD_ADDRESS', { kind: recvKind.value });
  recvIdx.value = Math.max(0, recvList.value.length - 1);
};

// ==================== Activity & SPV ====================
const actTab = ref<'history' | 'utxos'>('history');
const spvBusy = ref('');
const copiedTx = ref('');

const verifySpv = async (txid: string) => {
  spvBusy.value = txid;
  try {
    await sendExtMessage<SpvVerificationRecord>('EXT_VERIFY_SPV', { txid });
    await loadState();
  } finally {
    spvBusy.value = '';
  }
};

const copyTxid = async (txid: string) => {
  try {
    await navigator.clipboard.writeText(txid);
    copiedTx.value = txid;
    setTimeout(() => {
      if (copiedTx.value === txid) copiedTx.value = '';
    }, 1400);
  } catch {}
};

// ==================== Settings ====================
const setNet = ref<NetworkId>('mainnet');
const setElectrumText = ref('');
const setAutoLock = ref(15);
const seedRevealRef = ref<HTMLDialogElement | null>(null);
const seedRevealPw = ref('');
const showSeedRevealPw = ref(false);
const seedRevealErr = ref('');
const seedRevealText = ref('');

watchEffect(() => {
  const p = state.value?.profile;
  if (!p) return;
  setNet.value = p.network;
  setElectrumText.value = p.endpoints.electrumUrls.join('\n');
  setAutoLock.value = state.value?.autoLockMinutes ?? 15;
});

const applyPreset = (n: NetworkId) => {
  setNet.value = n;
  setElectrumText.value = DEFAULT_EXT_ENDPOINTS[n].electrumUrls.join('\n');
};

let seedRevealTimer: ReturnType<typeof setTimeout> | null = null;

const clearSeedAutoHide = () => {
  if (seedRevealTimer) {
    clearTimeout(seedRevealTimer);
    seedRevealTimer = null;
  }
};

const saveNetSettings = async () => {
  errorBanner.value = '';
  try {
    const electrumUrls = setElectrumText.value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    state.value = await sendExtMessage<ExtUiState>('EXT_UPDATE_SETTINGS', {
      network: setNet.value,
      autoLockMinutes: setAutoLock.value,
      endpoints: {
        electrumUrls,
        explorerUrl: DEFAULT_EXT_ENDPOINTS[setNet.value].explorerUrl,
        explorerBrowserUrl: DEFAULT_EXT_ENDPOINTS[setNet.value].explorerBrowserUrl
      }
    });
    await syncNow();
    notify('Settings saved');
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err);
  }
};

const revokeOrigin = async (origin: string) => {
  state.value = await sendExtMessage<ExtUiState>('EXT_REVOKE_SITE', { origin });
};

const exportBackup = async () => {
  errorBanner.value = '';
  try {
    const res = await sendExtMessage<{ backupJson: string }>('EXT_EXPORT_BACKUP');
    const blob = new Blob([res.backupJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `krista-ext-vault-${state.value?.profile?.network ?? 'mainnet'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err);
  }
};

const revealSeedSubmit = async () => {
  seedRevealErr.value = '';
  clearSeedAutoHide();
  try {
    const res = await sendExtMessage<{ mnemonic: string }>('EXT_REVEAL_MNEMONIC', {
      password: seedRevealPw.value
    });
    seedRevealText.value = res.mnemonic;
    seedRevealPw.value = '';
    showSeedRevealPw.value = false;
    seedRevealTimer = setTimeout(() => {
      closeSeedReveal();
    }, 60_000);
  } catch {
    seedRevealErr.value = t('wrongPassword');
  }
};

const closeSeedReveal = () => {
  clearSeedAutoHide();
  seedRevealText.value = '';
  seedRevealPw.value = '';
  seedRevealErr.value = '';
  showSeedRevealPw.value = false;
  seedRevealRef.value?.close();
};

const onPageVisibilityHide = () => {
  if (document.visibilityState === 'hidden') {
    closeSeedReveal();
  }
};

const fmtSats = (s?: string) => satoshisToKrista(BigInt(s || '0'));

onMounted(async () => {
  if (typeof window.matchMedia === 'function') {
    colorSchemeMq = window.matchMedia('(prefers-color-scheme: dark)');
    osPrefersDark.value = colorSchemeMq.matches;
    colorSchemeMq.addEventListener('change', onColorSchemeChange);
  }
  document.addEventListener('visibilitychange', onPageVisibilityHide);
  await loadState();
  if (state.value?.hasWallet && state.value.isUnlocked) {
    await sendExtMessage('EXT_TOUCH').catch(() => {});
    void syncNow();
  }
});

onBeforeUnmount(() => {
  colorSchemeMq?.removeEventListener('change', onColorSchemeChange);
  document.removeEventListener('visibilitychange', onPageVisibilityHide);
  clearSeedAutoHide();
  obPw.value = '';
  obPw2.value = '';
  restoreSeed.value = '';
  restoreKey.value = '';
  restoreBip38.value = '';
  unlockPw.value = '';
  seedRevealText.value = '';
  seedRevealPw.value = '';
});
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden bg-[var(--surface-page)] text-[var(--text-main)]">
    <!-- Loading -->
    <div v-if="!state" class="flex flex-1 items-center justify-center p-6">
      <div class="card-surface flex flex-col items-center gap-3 px-8 py-6 text-center">
        <BrandMark size="md" />
        <p class="font-mono text-xs font-medium text-[var(--text-muted)]">Loading KRISTA Vault…</p>
      </div>
    </div>

    <!-- Onboarding -->
    <div v-else-if="!state.hasWallet" class="vault-scroll flex-1 overflow-y-auto p-3.5 sm:p-5">
      <main class="mx-auto w-full max-w-md">
        <section class="card-surface space-y-3.5 p-4 sm:p-5">
          <header class="flex items-center justify-between gap-2 border-b border-[var(--border-card)] pb-3">
            <div class="flex items-center gap-2.5">
              <BrandMark size="sm" />
              <div>
                <h1 class="text-sm font-extrabold tracking-tight text-[var(--text-main)]">KRISTA</h1>
                <p class="text-[10px] font-medium text-[var(--text-muted)]">Non-Custodial Vault</p>
              </div>
            </div>
            <label for="ob-lang" class="visually-hidden">{{ t('language') }}</label>
            <select
              id="ob-lang"
              :value="lang"
              class="ext-input !w-auto !py-1.5 !px-2.5 text-xs font-medium"
              @change="setLanguage(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="l in GLOSSARY_LANGUAGES" :key="l.code" :value="l.code">
                {{ l.nativeName }}
              </option>
            </select>
          </header>

          <!-- Onboarding Mode Tabs (single row, border underline) -->
          <div
            role="tablist"
            aria-label="Wallet setup mode"
            class="tablist-row"
            @keydown="onTablistKeydown($event, ['create', 'restore', 'watch'] as const, obMode, (v) => { obMode = v; obErr = ''; })"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="obMode === 'create'"
              class="tab-underline-btn"
              @click="obMode = 'create'; obErr = ''"
            >
              {{ t('createWallet') }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="obMode === 'restore'"
              class="tab-underline-btn"
              @click="obMode = 'restore'; obErr = ''"
            >
              {{ t('restoreWallet') }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="obMode === 'watch'"
              class="tab-underline-btn"
              @click="obMode = 'watch'; obErr = ''"
            >
              {{ t('watchOnly') }}
            </button>
          </div>

          <!-- Shared Label & Network -->
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label for="ob-name" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('walletName') }}
              </label>
              <input id="ob-name" v-model="obName" type="text" class="ext-input mt-1 text-xs" />
            </div>
            <div>
              <label for="ob-net" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('network') }}
              </label>
              <select id="ob-net" v-model="obNetwork" class="ext-input mt-1 text-xs font-semibold">
                <option value="mainnet">Mainnet</option>
                <option value="testnet">Testnet</option>
                <option value="regtest">Regtest</option>
              </select>
            </div>
          </div>

          <!-- Create Wallet -->
          <form v-if="obMode === 'create'" class="space-y-3" @submit.prevent="handleCreate">
            <fieldset class="space-y-1.5">
              <legend class="text-[11px] font-semibold text-[var(--text-secondary)]">
                Recovery Phrase Length
              </legend>
              <div class="grid grid-cols-2 gap-2 text-xs font-bold">
                <label
                  class="flex cursor-pointer items-center justify-center gap-2 rounded-xl border p-2.5 transition-colors"
                  :class="
                    obWords === 12
                      ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                      : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                  "
                >
                  <input v-model="obWords" type="radio" name="ob-words" :value="12" />
                  <span>12 Words</span>
                </label>
                <label
                  class="flex cursor-pointer items-center justify-center gap-2 rounded-xl border p-2.5 transition-colors"
                  :class="
                    obWords === 24
                      ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                      : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                  "
                >
                  <input v-model="obWords" type="radio" name="ob-words" :value="24" />
                  <span>24 Words</span>
                </label>
              </div>
            </fieldset>

            <div>
              <label for="ob-pw1" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('password') }}
              </label>
              <span id="ob-pw-hint" class="field-hint">{{ t('passwordRule') }}</span>
              <div class="input-wrap relative">
                <input
                  id="ob-pw1"
                  v-model="obPw"
                  :type="showObPw1 ? 'text' : 'password'"
                  required
                  minlength="8"
                  autocomplete="new-password"
                  aria-describedby="ob-pw-hint"
                  data-error="ob-pw1-err"
                  class="ext-input pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  :aria-pressed="showObPw1"
                  :aria-label="showObPw1 ? 'Hide password' : 'Show password'"
                  class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
                  @click="showObPw1 = !showObPw1"
                >
                  <EyeOff v-if="showObPw1" class="h-4 w-4" aria-hidden="true" />
                  <Eye v-else class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div id="ob-pw1-err" class="error-msg">{{ t('passwordRule') }}</div>
            </div>

            <div>
              <label for="ob-pw2" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('passwordConfirm') }}
              </label>
              <div class="input-wrap relative mt-1">
                <input
                  id="ob-pw2"
                  v-model="obPw2"
                  :type="showObPw2 ? 'text' : 'password'"
                  required
                  minlength="8"
                  autocomplete="new-password"
                  class="ext-input pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  :aria-pressed="showObPw2"
                  :aria-label="showObPw2 ? 'Hide password' : 'Show password'"
                  class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
                  @click="showObPw2 = !showObPw2"
                >
                  <EyeOff v-if="showObPw2" class="h-4 w-4" aria-hidden="true" />
                  <Eye v-else class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <p v-if="obErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]">
              {{ obErr }}
            </p>
            <button type="submit" :disabled="obBusy" class="btn-cobalt w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60">
              {{ t('createWallet') }}
            </button>
          </form>

          <!-- Restore Wallet -->
          <form v-else-if="obMode === 'restore'" class="space-y-3" @submit.prevent="handleRestore">
            <div
              role="tablist"
              aria-label="Restore method"
              class="tablist-row"
              @keydown="onTablistKeydown($event, ['mnemonic', 'key'] as const, restoreSub, (v) => { restoreSub = v; })"
            >
              <button
                type="button"
                role="tab"
                :aria-selected="restoreSub === 'mnemonic'"
                class="tab-underline-btn"
                @click="restoreSub = 'mnemonic'"
              >
                BIP39
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="restoreSub === 'key'"
                class="tab-underline-btn"
                @click="restoreSub = 'key'"
              >
                WIF / BIP38
              </button>
            </div>

            <div v-if="restoreSub === 'mnemonic'">
              <label for="rst-seed" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('mnemonicLabel') }}
              </label>
              <textarea
                id="rst-seed"
                v-model="restoreSeed"
                rows="3"
                required
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                class="ext-input mt-1 font-mono text-xs"
              />
            </div>
            <div v-else class="space-y-2">
              <label for="rst-key" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('keyLabel') }}
              </label>
              <div class="input-wrap relative">
                <input
                  id="rst-key"
                  v-model="restoreKey"
                  :type="showRestoreKey ? 'text' : 'password'"
                  required
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  class="ext-input pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  :aria-pressed="showRestoreKey"
                  :aria-label="showRestoreKey ? 'Hide key' : 'Show key'"
                  class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
                  @click="showRestoreKey = !showRestoreKey"
                >
                  <EyeOff v-if="showRestoreKey" class="h-4 w-4" aria-hidden="true" />
                  <Eye v-else class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <label for="rst-bip38" class="visually-hidden">{{ t('bip38Pass') }}</label>
              <input
                id="rst-bip38"
                v-model="restoreBip38"
                type="password"
                :placeholder="t('bip38Pass')"
                class="ext-input text-xs"
              />
            </div>

            <div>
              <label for="rst-pw" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('password') }}
              </label>
              <span class="field-hint">{{ t('passwordRule') }}</span>
              <input
                id="rst-pw"
                v-model="obPw"
                type="password"
                required
                minlength="8"
                autocomplete="new-password"
                class="ext-input font-mono text-xs"
              />
            </div>

            <p v-if="obErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]">
              {{ obErr }}
            </p>
            <button type="submit" :disabled="obBusy" class="btn-cobalt w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60">
              {{ t('restoreWallet') }}
            </button>
          </form>

          <!-- Watch-Only -->
          <form v-else class="space-y-3" @submit.prevent="handleWatchOnly">
            <div>
              <label for="watch-in" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('watchInputLabel') }}
              </label>
              <textarea
                id="watch-in"
                v-model="watchInput"
                rows="3"
                required
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                class="ext-input mt-1 font-mono text-xs"
              />
            </div>
            <p v-if="obErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]">
              {{ obErr }}
            </p>
            <button type="submit" :disabled="obBusy" class="btn-coral w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60">
              {{ t('watchOnly') }}
            </button>
          </form>
        </section>
      </main>
    </div>

    <!-- Locked Screen -->
    <div v-else-if="!state.isUnlocked" class="vault-scroll flex flex-1 items-center justify-center overflow-y-auto p-4">
      <main class="w-full max-w-sm">
        <section class="vault-hero space-y-4 p-5">
          <div class="flex flex-col items-center text-center">
            <div class="relative">
              <BrandMark size="lg" />
              <span class="absolute -right-1.5 -bottom-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border-card)] bg-[var(--surface-elevated)] text-[var(--accent)]">
                <Lock class="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <h1 class="mt-3 text-base font-extrabold tracking-tight text-[var(--text-main)]">
              {{ t('unlockTitle') }}
            </h1>
            <p class="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)]">
              <span>{{ state.profile?.label }}</span>
              <span aria-hidden="true">·</span>
              <span class="text-[var(--accent)] uppercase">{{ state.profile?.network }}</span>
            </p>
          </div>

          <form class="space-y-3" @submit.prevent="handleUnlock">
            <div>
              <label for="unlock-pw" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {{ t('password') }}
              </label>
              <div class="input-wrap relative mt-1">
                <input
                  id="unlock-pw"
                  v-model="unlockPw"
                  :type="showUnlockPw ? 'text' : 'password'"
                  required
                  autofocus
                  autocomplete="current-password"
                  :placeholder="t('password')"
                  class="ext-input pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  :aria-pressed="showUnlockPw"
                  :aria-label="showUnlockPw ? 'Hide password' : 'Show password'"
                  class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
                  @click="showUnlockPw = !showUnlockPw"
                >
                  <EyeOff v-if="showUnlockPw" class="h-4 w-4" aria-hidden="true" />
                  <Eye v-else class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <p v-if="unlockErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]">
              {{ unlockErr }}
            </p>

            <button
              type="submit"
              :disabled="unlockBusy"
              class="btn-cobalt w-full rounded-xl py-2.5 text-sm font-bold disabled:opacity-60"
            >
              {{ t('unlockBtn') }}
            </button>
          </form>

          <div class="border-t border-[var(--border-card)] pt-3 text-center">
            <button
              type="button"
              class="text-xs font-semibold text-[var(--status-danger)] transition-opacity hover:underline"
              @click="wipeDialogRef?.showModal()"
            >
              {{ t('wipeWallet') }}
            </button>
          </div>
        </section>
      </main>
    </div>

    <!-- Main Unlocked Shell (Pinned Header + Scrollable Main + Pinned 5-Icon Bottom Dock) -->
    <template v-else>
      <!-- Single-Row Header -->
      <header class="vault-chrome-bar z-20 flex shrink-0 items-center justify-between border-b border-[var(--border-card)] px-3.5 py-2.5">
        <div class="flex min-w-0 items-center gap-2.5">
          <BrandMark size="sm" />
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-extrabold tracking-tight text-[var(--text-main)]">
                KRISTA
              </span>
              <span
                v-if="state.isWatchOnly"
                class="rounded border border-[color-mix(in_oklab,var(--brand-coral)_35%,transparent)] bg-[color-mix(in_oklab,var(--brand-coral)_14%,transparent)] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[var(--accent-coral)]"
              >
                {{ t('watchOnlyBadge') }}
              </span>
            </div>
            <button
              type="button"
              :disabled="syncing"
              class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-main)]"
              @click="syncNow"
            >
              <span
                class="inline-block h-1.5 w-1.5 rounded-full"
                :class="
                  syncing
                    ? 'animate-pulse bg-[var(--accent)]'
                    : state.snapshot
                      ? 'bg-[var(--status-ok)]'
                      : 'bg-[var(--status-warn)]'
                "
                aria-hidden="true"
              />
              <span v-if="syncing">{{ networkLabel }} · Syncing…</span>
              <span v-else-if="state.snapshot">
                {{ networkLabel }} #{{ state.snapshot.tipHeight.toLocaleString() }}
              </span>
              <span v-else>{{ networkLabel }} · {{ t('offlineTip') }}</span>
            </button>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <button
            v-if="props.surface === 'popup'"
            type="button"
            :title="t('openSidePanel')"
            :aria-label="t('openSidePanel')"
            class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-card)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-main)]"
            @click="openSidePanel"
          >
            <PanelRightOpen class="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            v-if="!state.isWatchOnly"
            type="button"
            :title="t('lockBtn')"
            :aria-label="t('lockBtn')"
            class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[color-mix(in_oklab,var(--brand-coral)_35%,transparent)] hover:bg-[var(--surface-elevated)] hover:text-[var(--accent-coral)]"
            @click="handleLock"
          >
            <Lock class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      <!-- Scrollable Center Content -->
      <main class="vault-scroll flex-1 min-h-0 overflow-y-auto px-3.5 py-3">
        <div class="mx-auto w-full max-w-2xl space-y-3">
          <p
            v-if="errorBanner"
            role="alert"
            class="flex items-start gap-2 rounded-xl border border-[color-mix(in_oklab,var(--status-danger)_40%,transparent)] bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]"
          >
            <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{{ errorBanner }}</span>
          </p>

          <!-- 1. Overview -->
          <WalletOverview
            v-if="tab === 'overview'"
            :state="state"
            :syncing="syncing"
            :spv-busy="spvBusy"
            :lang="lang"
            :balance-masked="balanceMasked"
            @toggle-mask="balanceMasked = !balanceMasked"
            @navigate="(next) => (tab = next)"
            @sync="syncNow"
            @verify-spv="verifySpv"
          />

          <!-- 2. Send -->
          <section v-else-if="tab === 'send'" class="card-surface space-y-3 p-4">
            <div class="flex items-center justify-between border-b border-[var(--border-card)] pb-2.5">
              <h1 class="text-sm font-extrabold tracking-tight text-[var(--text-main)]">
                {{ t('send') }} KRISTA
              </h1>
              <span class="font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                {{ t('spendable') }}: {{ fmtSats(state.snapshot?.spendableSatoshis) }}
              </span>
            </div>

            <form class="space-y-3" @submit.prevent="reviewSend">
              <div>
                <label for="ext-send-to" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                  {{ t('recipient') }}
                </label>
                <input
                  id="ext-send-to"
                  v-model="sendTo"
                  type="text"
                  required
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  placeholder="KT... / kt1q... / kt1p... / kristatech:"
                  class="ext-input mt-1 font-mono text-xs"
                />
              </div>

              <div>
                <div class="flex items-center justify-between">
                  <label for="ext-send-amt" class="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {{ t('amount') }}
                  </label>
                  <button
                    type="button"
                    class="rounded-md border border-[var(--border-card)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--accent)] transition-colors hover:border-[var(--border-strong)]"
                    @click="sendAmount = fmtSats(state.snapshot?.spendableSatoshis)"
                  >
                    {{ t('max') }}
                  </button>
                </div>
                <input
                  id="ext-send-amt"
                  v-model="sendAmount"
                  type="text"
                  inputmode="decimal"
                  required
                  pattern="^[0-9]+(\.[0-9]{1,8})?$"
                  placeholder="0.00000000"
                  class="ext-input mt-1 font-mono text-xs"
                />
              </div>

              <!-- Fee Speed Radio Cards -->
              <fieldset class="space-y-1.5">
                <legend class="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {{ t('feeTier') }}
                </legend>
                <div class="grid grid-cols-3 gap-1.5 text-xs">
                  <label
                    class="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border p-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)]"
                    :class="
                      sendFeeTier === 'economy'
                        ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                        : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                    "
                  >
                    <input v-model="sendFeeTier" type="radio" name="send-fee-tier" value="economy" class="visually-hidden" />
                    <span class="text-[11px] font-bold">{{ t('feeEconomy') }}</span>
                    <span class="font-mono text-[9px] text-[var(--text-muted)]">
                      {{ formatSatPerByte(state.snapshot?.feeEconomySatPerKb) }} sat/vB
                    </span>
                  </label>

                  <label
                    class="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border p-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)]"
                    :class="
                      sendFeeTier === 'standard'
                        ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                        : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                    "
                  >
                    <input v-model="sendFeeTier" type="radio" name="send-fee-tier" value="standard" class="visually-hidden" />
                    <span class="text-[11px] font-bold">{{ t('feeStandard') }}</span>
                    <span class="font-mono text-[9px] text-[var(--text-muted)]">
                      {{ formatSatPerByte(state.snapshot?.feeStandardSatPerKb) }} sat/vB
                    </span>
                  </label>

                  <label
                    class="flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border p-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)]"
                    :class="
                      sendFeeTier === 'fast'
                        ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                        : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                    "
                  >
                    <input v-model="sendFeeTier" type="radio" name="send-fee-tier" value="fast" class="visually-hidden" />
                    <span class="text-[11px] font-bold">{{ t('feeFast') }}</span>
                    <span class="font-mono text-[9px] text-[var(--text-muted)]">
                      {{ formatSatPerByte(state.snapshot?.feeFastSatPerKb) }} sat/vB
                    </span>
                  </label>
                </div>
              </fieldset>

              <!-- Collapsible Advanced Options: OP_RETURN Memo & PoL CLTV Height -->
              <details class="group card-subtle overflow-hidden">
                <summary class="flex cursor-pointer select-none items-center justify-between px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]">
                  <span class="flex items-center gap-1.5">
                    <ChevronRight
                      class="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform group-open:rotate-90"
                      aria-hidden="true"
                    />
                    <span>OP_RETURN &amp; PoL Lock</span>
                  </span>
                  <span class="font-mono text-[10px] text-[var(--text-muted)]">
                    {{ sendMemo.trim() || sendPolHeight.trim() ? 'Configured' : 'Optional' }}
                  </span>
                </summary>

                <div class="space-y-3 border-t border-[var(--border-card)] p-3">
                  <div>
                    <label for="ext-memo" class="block text-[11px] font-semibold text-[var(--text-secondary)]">
                      {{ t('opReturnLabel') }}
                    </label>
                    <input
                      id="ext-memo"
                      v-model="sendMemo"
                      type="text"
                      maxlength="160"
                      class="ext-input mt-1 text-xs"
                    />
                    <div
                      v-if="sendMemo.trim()"
                      class="security-alert-banner mt-2 flex items-start gap-2 p-2 text-[11px]"
                    >
                      <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-coral)]" aria-hidden="true" />
                      <span class="text-[var(--text-secondary)]">{{ t('opReturnWarn') }}</span>
                    </div>
                  </div>

                  <div>
                    <div class="flex items-center justify-between">
                      <label for="ext-pol" class="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                        <span>{{ t('polHeightLabel') }}</span>
                        <TermDialog term-id="cltv" :lang="lang" :close-label="t('close')" />
                      </label>
                      <span v-if="state.snapshot" class="font-mono text-[10px] text-[var(--text-muted)]">
                        Tip #{{ state.snapshot.tipHeight }}
                      </span>
                    </div>
                    <input
                      id="ext-pol"
                      v-model="sendPolHeight"
                      type="number"
                      min="1"
                      class="ext-input mt-1 font-mono text-xs"
                    />
                  </div>
                </div>
              </details>

              <p
                v-if="sendErr"
                role="alert"
                class="rounded-lg bg-[var(--status-danger-bg)] p-2.5 text-xs font-medium text-[var(--status-danger)]"
              >
                {{ sendErr }}
              </p>

              <button
                type="submit"
                :disabled="sendBusy"
                class="btn-coral w-full rounded-xl py-2.5 text-xs font-extrabold disabled:opacity-60"
              >
                {{ sendBusy ? 'Preparing…' : t('reviewSend') }}
              </button>
            </form>
          </section>

          <!-- 3. Receive -->
          <section v-else-if="tab === 'receive'" class="card-surface space-y-3 p-4">
            <div class="flex items-center justify-between">
              <h1 class="text-sm font-extrabold tracking-tight text-[var(--text-main)]">
                {{ t('receive') }} KRISTA
              </h1>
              <TermDialog term-id="taproot" :lang="lang" :close-label="t('close')" />
            </div>

            <!-- Single-Row Address Type Tabs -->
            <div
              role="tablist"
              aria-label="Address type"
              class="tablist-row"
              @keydown="
                onTablistKeydown(
                  $event,
                  (state.profile?.publicAddresses.taproot.length ?? 0) > 0
                    ? (['p2pkh', 'taproot'] as const)
                    : (['p2pkh'] as const),
                  recvKind,
                  (v) => {
                    recvKind = v;
                    recvIdx = 0;
                  }
                )
              "
            >
              <button
                type="button"
                role="tab"
                :aria-selected="recvKind === 'p2pkh'"
                class="tab-underline-btn"
                @click="recvKind = 'p2pkh'; recvIdx = 0"
              >
                {{ t('standardAddr') }}
              </button>
              <button
                v-if="(state.profile?.publicAddresses.taproot.length ?? 0) > 0"
                type="button"
                role="tab"
                :aria-selected="recvKind === 'taproot'"
                class="tab-underline-btn"
                @click="recvKind = 'taproot'; recvIdx = 0"
              >
                {{ t('taprootAddr') }}
              </button>
            </div>

            <!-- Framed High-Contrast White QR Card -->
            <div class="flex flex-col items-center rounded-2xl border border-[var(--border-card)] bg-white p-3.5 shadow-sm">
              <img v-if="qrUrl" :src="qrUrl" :alt="recvAddr" class="h-44 w-44" />
              <p class="mt-2 break-all text-center font-mono text-[11px] font-semibold text-slate-900">
                {{ recvAddr }}
              </p>
            </div>

            <div class="flex gap-2">
              <label for="ext-recv-idx" class="visually-hidden">Receive Address Index</label>
              <select id="ext-recv-idx" v-model.number="recvIdx" class="ext-input font-mono text-xs">
                <option v-for="(a, i) in recvList" :key="a" :value="i">#{{ i }} {{ a }}</option>
              </select>
              <button
                v-if="state.profile?.mode === 'hd'"
                type="button"
                class="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-bold text-[var(--accent)] transition-colors hover:border-[var(--accent)]"
                @click="nextAddress"
              >
                <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{{ t('nextAddress').replace(/^\+\s*/, '') }}</span>
              </button>
            </div>

            <div>
              <label for="ext-recv-amt" class="visually-hidden">{{ t('amount') }}</label>
              <input
                id="ext-recv-amt"
                v-model="recvAmount"
                type="text"
                inputmode="decimal"
                placeholder="Optional amount (KRISTA)"
                class="ext-input font-mono text-xs"
              />
            </div>

            <button
              type="button"
              class="btn-cobalt flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold"
              @click="copyText(recvAddr)"
            >
              <Check v-if="copiedState" class="h-4 w-4" aria-hidden="true" />
              <Copy v-else class="h-4 w-4" aria-hidden="true" />
              <span>{{ copiedState ? t('copied') : t('copy') }}</span>
            </button>
          </section>

          <!-- 4. Activity & UTXOs -->
          <section v-else-if="tab === 'activity'" class="card-surface space-y-3 p-3.5">
            <div class="flex items-center justify-between">
              <h1 class="text-sm font-extrabold tracking-tight text-[var(--text-main)]">
                {{ t('activity') }}
              </h1>
              <button
                type="button"
                :disabled="syncing"
                class="inline-flex items-center gap-1 rounded-lg border border-[var(--border-card)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                @click="syncNow"
              >
                <RefreshCw class="h-3 w-3" :class="syncing ? 'animate-spin' : ''" aria-hidden="true" />
                <span>Sync</span>
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Activity sections"
              class="tablist-row"
              @keydown="onTablistKeydown($event, ['history', 'utxos'] as const, actTab, (v) => { actTab = v; })"
            >
              <button
                type="button"
                role="tab"
                :aria-selected="actTab === 'history'"
                class="tab-underline-btn"
                @click="actTab = 'history'"
              >
                {{ t('history') }} ({{ state.snapshot?.history.length ?? 0 }})
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="actTab === 'utxos'"
                class="tab-underline-btn"
                @click="actTab = 'utxos'"
              >
                {{ t('utxos') }} ({{ state.snapshot?.utxos.length ?? 0 }})
              </button>
            </div>

            <!-- Transactions Table / Adaptive Cards -->
            <div
              v-if="actTab === 'history'"
              tabindex="0"
              role="region"
              aria-label="Transactions"
              class="table-wrapper"
            >
              <p v-if="!state.snapshot?.history.length" class="p-6 text-center text-xs text-[var(--text-muted)]">
                No transactions found yet.
              </p>
              <table
                v-else
                class="ext-table"
                :style="{ '--label-2': JSON.stringify('Block'), '--label-3': JSON.stringify('SPV') }"
              >
                <thead>
                  <tr>
                    <th scope="col">TXID</th>
                    <th scope="col">Block</th>
                    <th scope="col">SPV</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="h in state.snapshot.history" :key="h.txid">
                    <th scope="row" class="font-mono text-[11px]">
                      <div class="flex items-center justify-between gap-2">
                        <span>{{ shortenMiddle(h.txid, 8, 6) }}</span>
                        <button
                          type="button"
                          :aria-label="t('copy')"
                          class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-main)]"
                          @click="copyTxid(h.txid)"
                        >
                          <Check v-if="copiedTx === h.txid" class="h-3 w-3 text-[var(--status-ok)]" aria-hidden="true" />
                          <Copy v-else class="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </th>
                    <td class="font-mono text-[11px]">
                      {{ h.height ? `#${h.height.toLocaleString()}` : 'Mempool' }}
                      <span v-if="h.confirmations > 0" class="ml-1 text-[10px] text-[var(--text-muted)]">
                        ({{ h.confirmations }}c)
                      </span>
                    </td>
                    <td>
                      <span
                        v-if="state.spvResults[h.txid]?.verified"
                        class="inline-flex items-center gap-1 rounded border border-[color-mix(in_oklab,var(--status-ok)_35%,transparent)] bg-[var(--status-ok-bg)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--status-ok)]"
                      >
                        <ShieldCheck class="h-3 w-3" aria-hidden="true" />
                        <span>{{ t('spvOk') }}</span>
                      </span>
                      <span
                        v-else-if="state.spvResults[h.txid]"
                        class="inline-flex items-center gap-1 rounded border border-[color-mix(in_oklab,var(--status-danger)_35%,transparent)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--status-danger)]"
                      >
                        <ShieldAlert class="h-3 w-3" aria-hidden="true" />
                        <span>{{ t('spvFail') }}</span>
                      </span>
                      <button
                        v-else-if="h.confirmations > 0"
                        type="button"
                        :disabled="spvBusy === h.txid"
                        class="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--accent)] transition-colors hover:border-[var(--accent)] disabled:opacity-60"
                        @click="verifySpv(h.txid)"
                      >
                        {{ spvBusy === h.txid ? '...' : t('verifySpv') }}
                      </button>
                      <span v-else class="font-mono text-[10px] text-[var(--text-muted)]">Unconfirmed</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- UTXOs Table / Adaptive Cards -->
            <div
              v-else
              tabindex="0"
              role="region"
              aria-label="UTXOs"
              class="table-wrapper"
            >
              <p v-if="!state.snapshot?.utxos.length" class="p-6 text-center text-xs text-[var(--text-muted)]">
                No spendable or locked UTXOs yet.
              </p>
              <table
                v-else
                class="ext-table"
                :style="{ '--label-2': JSON.stringify('KRISTA'), '--label-3': JSON.stringify('Type') }"
              >
                <thead>
                  <tr>
                    <th scope="col">Outpoint</th>
                    <th scope="col">KRISTA</th>
                    <th scope="col">Type</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="u in state.snapshot.utxos" :key="`${u.txid}:${u.vout}`">
                    <th scope="row" class="font-mono text-[11px]">
                      {{ shortenMiddle(u.txid, 7, 5) }}:{{ u.vout }}
                    </th>
                    <td class="font-mono text-[11px] font-bold tabular-nums">
                      {{ fmtSats(u.satoshis) }}
                    </td>
                    <td class="text-[11px]">
                      <span class="font-medium">{{ getSimpleScriptLabel(u.scriptType, lang) }}</span>
                      <span
                        v-if="u.lockHeight"
                        class="ml-1.5 inline-flex rounded bg-[var(--status-warn-bg)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--status-warn)]"
                      >
                        PoL #{{ u.lockHeight }}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <!-- 5. Settings / Tools / Glossary Hub -->
          <section v-else-if="tab === 'more'" class="space-y-3">
            <!-- Single-row 3-segment switcher -->
            <div class="card-surface overflow-hidden px-2 pt-1">
              <div
                role="tablist"
                aria-label="More sections"
                class="tablist-row"
                @keydown="onTablistKeydown($event, ['settings', 'tools', 'glossary'] as const, moreSection, (v) => { moreSection = v; })"
              >
                <button
                  type="button"
                  role="tab"
                  :aria-selected="moreSection === 'settings'"
                  class="tab-underline-btn inline-flex items-center justify-center gap-1.5"
                  @click="moreSection = 'settings'"
                >
                  <Settings class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{{ t('settings') }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="moreSection === 'tools'"
                  class="tab-underline-btn inline-flex items-center justify-center gap-1.5"
                  @click="moreSection = 'tools'"
                >
                  <Wrench class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{{ t('tools') }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="moreSection === 'glossary'"
                  class="tab-underline-btn inline-flex items-center justify-center gap-1.5"
                  @click="moreSection = 'glossary'"
                >
                  <BookOpen class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{{ t('glossary') }}</span>
                </button>
              </div>
            </div>

            <!-- Settings Segment -->
            <div v-if="moreSection === 'settings'" class="space-y-3">
              <!-- Appearance & Language -->
              <div class="card-surface space-y-3 p-3.5">
                <div>
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-bold text-[var(--text-main)]">{{ t('appearance') }}</span>
                    <span v-if="state.theme === 'system'" class="font-mono text-[10px] text-[var(--text-muted)]">
                      Currently {{ osPrefersDark ? 'Dark' : 'Light' }}
                    </span>
                  </div>
                  <div class="mt-1.5 grid grid-cols-3 gap-1.5 text-xs font-semibold">
                    <button
                      type="button"
                      :aria-pressed="state.theme === 'system'"
                      class="flex items-center justify-center gap-1.5 rounded-xl border py-2 transition-colors"
                      :class="
                        state.theme === 'system'
                          ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                          : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      "
                      @click="setTheme('system')"
                    >
                      <Monitor class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{{ t('themeSystem') }}</span>
                    </button>

                    <button
                      type="button"
                      :aria-pressed="state.theme === 'light'"
                      class="flex items-center justify-center gap-1.5 rounded-xl border py-2 transition-colors"
                      :class="
                        state.theme === 'light'
                          ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                          : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      "
                      @click="setTheme('light')"
                    >
                      <Sun class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{{ t('themeLight') }}</span>
                    </button>

                    <button
                      type="button"
                      :aria-pressed="state.theme === 'dark'"
                      class="flex items-center justify-center gap-1.5 rounded-xl border py-2 transition-colors"
                      :class="
                        state.theme === 'dark'
                          ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                          : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      "
                      @click="setTheme('dark')"
                    >
                      <Moon class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{{ t('themeDark') }}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label for="ext-lang" class="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)]">
                    <Globe class="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{{ t('language') }}</span>
                  </label>
                  <select
                    id="ext-lang"
                    :value="lang"
                    class="ext-input mt-1 text-xs font-medium"
                    @change="setLanguage(($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="l in GLOSSARY_LANGUAGES" :key="l.code" :value="l.code">
                      {{ l.nativeName }} ({{ l.name }})
                    </option>
                  </select>
                </div>
              </div>

              <!-- Network & Electrum -->
              <div class="card-surface space-y-2.5 p-3.5">
                <div class="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)]">
                  <Server class="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>{{ t('network') }} &amp; {{ t('electrumUrls') }}</span>
                </div>

                <div class="grid grid-cols-3 gap-1.5 text-xs">
                  <button
                    v-for="n in (['mainnet', 'testnet', 'regtest'] as const)"
                    :key="n"
                    type="button"
                    :aria-pressed="setNet === n"
                    class="rounded-xl border py-1.5 font-mono text-[11px] font-bold uppercase transition-colors"
                    :class="
                      setNet === n
                        ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-[var(--accent)]'
                        : 'border-[var(--border-card)] bg-[var(--surface-subtle)] text-[var(--text-muted)]'
                    "
                    @click="applyPreset(n)"
                  >
                    {{ n }}
                  </button>
                </div>

                <label for="ext-electrum-urls" class="visually-hidden">{{ t('electrumUrls') }}</label>
                <textarea
                  id="ext-electrum-urls"
                  v-model="setElectrumText"
                  rows="2"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  class="ext-input font-mono text-[11px]"
                />

                <div class="flex items-center justify-between gap-2">
                  <label for="ext-lock-mins" class="text-xs font-semibold text-[var(--text-secondary)]">
                    {{ t('autoLockLabel') }}
                  </label>
                  <input
                    id="ext-lock-mins"
                    v-model.number="setAutoLock"
                    type="number"
                    min="1"
                    max="120"
                    class="ext-input !w-20 text-center font-mono text-xs"
                  />
                </div>

                <button
                  type="button"
                  class="btn-cobalt w-full rounded-xl py-2 text-xs font-bold"
                  @click="saveNetSettings"
                >
                  {{ t('saveReconnect') }}
                </button>
              </div>

              <!-- Connected Websites -->
              <div class="card-surface space-y-2 p-3.5">
                <h2 class="text-xs font-extrabold tracking-wide text-[var(--text-main)] uppercase">
                  {{ t('connectedApps') }}
                </h2>
                <p v-if="state.connectedSites.length === 0" class="text-xs text-[var(--text-muted)]">
                  {{ t('noConnectedApps') }}
                </p>
                <ul v-else class="space-y-1.5">
                  <li
                    v-for="site in state.connectedSites"
                    :key="site.origin"
                    class="card-subtle flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <span class="truncate font-mono text-[11px]" :title="site.origin">{{ site.origin }}</span>
                    <button
                      type="button"
                      class="shrink-0 font-bold text-[var(--status-danger)] hover:underline"
                      @click="revokeOrigin(site.origin)"
                    >
                      {{ t('disconnect') }}
                    </button>
                  </li>
                </ul>
              </div>

              <!-- Backup, Seed & Wipe -->
              <div class="card-surface grid grid-cols-1 gap-2 p-3.5">
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-bold text-[var(--text-main)] transition-colors hover:border-[var(--accent)]"
                  @click="exportBackup"
                >
                  <Download class="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>{{ t('exportBackup') }}</span>
                </button>

                <button
                  v-if="state.profile?.mode === 'hd'"
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-bold text-[var(--text-main)] transition-colors hover:border-[var(--accent)]"
                  @click="seedRevealRef?.showModal()"
                >
                  <KeyRound class="h-3.5 w-3.5 text-[var(--accent-coral)]" aria-hidden="true" />
                  <span>{{ t('revealSeed') }}</span>
                </button>

                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border border-[color-mix(in_oklab,var(--status-danger)_40%,transparent)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-bold text-[var(--status-danger)] transition-opacity hover:opacity-90"
                  @click="wipeDialogRef?.showModal()"
                >
                  <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{{ t('wipeWallet') }}</span>
                </button>
              </div>
            </div>

            <!-- Tools Segment -->
            <WalletTools
              v-else-if="moreSection === 'tools'"
              :is-watch-only="state.isWatchOnly"
              :lang="lang"
              @synced="syncNow"
            />

            <!-- Glossary Segment -->
            <WalletGlossary v-else :lang="lang" />
          </section>
        </div>
      </main>

      <!-- Pinned 5-Icon Bottom Navigation Dock -->
      <nav
        aria-label="Wallet sections"
        class="vault-chrome-bar z-20 grid shrink-0 border-t border-[var(--border-card)] px-1.5"
        :class="state.isWatchOnly ? 'grid-cols-4' : 'grid-cols-5'"
      >
        <button
          type="button"
          class="dock-btn"
          :aria-current="tab === 'overview' ? 'page' : undefined"
          @click="tab = 'overview'"
        >
          <Home class="h-4.5 w-4.5" aria-hidden="true" />
          <span class="text-[10px] tracking-tight">{{ t('overview') }}</span>
        </button>

        <button
          v-if="!state.isWatchOnly"
          type="button"
          class="dock-btn"
          :aria-current="tab === 'send' ? 'page' : undefined"
          @click="tab = 'send'"
        >
          <ArrowUpRight class="h-4.5 w-4.5" aria-hidden="true" />
          <span class="text-[10px] tracking-tight">{{ t('send') }}</span>
        </button>

        <button
          type="button"
          class="dock-btn"
          :aria-current="tab === 'receive' ? 'page' : undefined"
          @click="tab = 'receive'"
        >
          <ArrowDownLeft class="h-4.5 w-4.5" aria-hidden="true" />
          <span class="text-[10px] tracking-tight">{{ t('receive') }}</span>
        </button>

        <button
          type="button"
          class="dock-btn"
          :aria-current="tab === 'activity' ? 'page' : undefined"
          @click="tab = 'activity'"
        >
          <Activity class="h-4.5 w-4.5" aria-hidden="true" />
          <span class="text-[10px] tracking-tight">{{ t('activity') }}</span>
        </button>

        <button
          type="button"
          class="dock-btn"
          :aria-current="tab === 'more' ? 'page' : undefined"
          @click="tab = 'more'"
        >
          <Settings class="h-4.5 w-4.5" aria-hidden="true" />
          <span class="text-[10px] tracking-tight">{{ t('settings') }}</span>
        </button>
      </nav>
    </template>

    <!-- Recovery Phrase Modal -->
    <dialog
      ref="createDialogRef"
      closedby="none"
      aria-labelledby="ext-seed-title"
      @cancel="(e) => { if (!seedConfirmed) e.preventDefault(); }"
      @close="() => { if (createDialogRef) createDialogRef.returnValue = ''; }"
    >
      <div class="space-y-3">
        <h2 id="ext-seed-title" class="text-base font-extrabold text-[var(--text-main)]">
          {{ t('recoveryTitle') }}
        </h2>
        <div class="security-alert-banner flex items-start gap-2 p-2.5 text-xs">
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-coral)]" aria-hidden="true" />
          <p class="text-[var(--text-secondary)]">{{ t('recoveryWarn') }}</p>
        </div>
        <ol class="grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--border-card)] bg-[var(--surface-subtle)] p-2.5 font-mono text-[11px]">
          <li
            v-for="(word, idx) in createdWordsList"
            :key="`${idx}-${word}`"
            class="flex items-center gap-1 rounded-md bg-[var(--surface-card)] px-1.5 py-1"
          >
            <span class="text-[9px] text-[var(--text-muted)]">{{ idx + 1 }}.</span>
            <span class="font-semibold text-[var(--text-main)]">{{ word }}</span>
          </li>
        </ol>
        <label class="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
          <input v-model="seedConfirmed" type="checkbox" autofocus />
          <span>{{ t('backupCheck') }}</span>
        </label>
        <button
          type="button"
          :disabled="!seedConfirmed"
          class="btn-cobalt w-full rounded-xl py-2.5 text-xs font-bold disabled:opacity-40"
          @click="closeSeedBackupModal"
        >
          {{ t('close') }}
        </button>
      </div>
    </dialog>

    <!-- Confirm Send Modal -->
    <dialog
      ref="sendConfirmRef"
      aria-labelledby="ext-send-conf"
      @close="() => { if (sendConfirmRef) sendConfirmRef.returnValue = ''; }"
    >
      <div v-if="sendPreview" class="space-y-3">
        <div class="flex items-center justify-between border-b border-[var(--border-card)] pb-2.5">
          <h2 id="ext-send-conf" class="text-base font-extrabold text-[var(--text-main)]">
            {{ t('signBroadcast') }}
          </h2>
          <button
            type="button"
            :aria-label="t('cancel')"
            class="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-main)]"
            @click="sendConfirmRef?.close('cancel')"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div class="card-subtle divide-y divide-[var(--border-card)] p-3 text-xs">
          <div class="pb-2">
            <span class="block text-[10px] font-semibold text-[var(--text-muted)] uppercase">{{ t('recipient') }}</span>
            <p class="mt-0.5 break-all font-mono text-[11px] font-semibold text-[var(--text-main)]">
              {{ sendPreview.destinationAddress }}
            </p>
          </div>
          <div class="flex items-center justify-between py-2">
            <span class="text-[var(--text-muted)]">{{ t('amount') }}</span>
            <span class="font-mono font-extrabold text-[var(--text-main)]">
              {{ fmtSats(sendPreview.amountSatoshis) }} KRISTA
            </span>
          </div>
          <div class="flex items-center justify-between py-2">
            <span class="text-[var(--text-muted)]">Fee ({{ sendPreview.size }} B)</span>
            <span class="font-mono font-semibold text-[var(--accent)]">
              {{ fmtSats(sendPreview.feeSatoshis) }} KRISTA
            </span>
          </div>
          <div v-if="sendPreview.polLockHeight" class="flex items-center justify-between pt-2">
            <span class="text-[var(--text-muted)]">PoL Lock</span>
            <span class="font-mono font-bold text-[var(--status-warn)]">
              #{{ sendPreview.polLockHeight.toLocaleString() }}
            </span>
          </div>
        </div>

        <div v-if="sendPreview.opReturn1000xWarning" class="security-alert-banner flex items-start gap-2 p-2.5 text-[11px]">
          <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-coral)]" aria-hidden="true" />
          <span class="text-[var(--text-secondary)]">{{ t('opReturnWarn') }}</span>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            autofocus
            :disabled="broadcastBusy"
            class="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
            @click="sendConfirmRef?.close('cancel')"
          >
            {{ t('cancel') }}
          </button>
          <button
            type="button"
            :disabled="broadcastBusy"
            class="btn-coral rounded-xl px-3 py-2 text-xs font-extrabold disabled:opacity-60"
            @click="broadcastSend"
          >
            {{ broadcastBusy ? 'Broadcasting…' : t('signBroadcast') }}
          </button>
        </div>
      </div>
    </dialog>

    <!-- Seed Reveal Modal -->
    <dialog
      ref="seedRevealRef"
      aria-labelledby="ext-rev-title"
      @close="() => { if (seedRevealRef) seedRevealRef.returnValue = ''; seedRevealText = ''; seedRevealPw = ''; seedRevealErr = ''; showSeedRevealPw = false; }"
    >
      <div class="space-y-3">
        <div class="flex items-center justify-between">
          <h2 id="ext-rev-title" class="text-base font-extrabold text-[var(--text-main)]">
            {{ t('revealSeed') }}
          </h2>
          <button
            type="button"
            :aria-label="t('close')"
            class="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]"
            @click="closeSeedReveal"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form v-if="!seedRevealText" class="space-y-3" @submit.prevent="revealSeedSubmit">
          <div class="input-wrap relative">
            <label for="ext-rev-pw" class="visually-hidden">{{ t('password') }}</label>
            <input
              id="ext-rev-pw"
              v-model="seedRevealPw"
              :type="showSeedRevealPw ? 'text' : 'password'"
              required
              autofocus
              autocomplete="current-password"
              :placeholder="t('password')"
              class="ext-input pr-10 font-mono text-xs"
            />
            <button
              type="button"
              :aria-pressed="showSeedRevealPw"
              :aria-label="showSeedRevealPw ? 'Hide password' : 'Show password'"
              class="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
              @click="showSeedRevealPw = !showSeedRevealPw"
            >
              <EyeOff v-if="showSeedRevealPw" class="h-4 w-4" aria-hidden="true" />
              <Eye v-else class="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p v-if="seedRevealErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2 text-xs text-[var(--status-danger)]">
            {{ seedRevealErr }}
          </p>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="rounded-xl border border-[var(--border-card)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)]"
              @click="closeSeedReveal"
            >
              {{ t('cancel') }}
            </button>
            <button type="submit" class="btn-cobalt rounded-xl px-3 py-2 text-xs font-bold">
              {{ t('revealSeed') }}
            </button>
          </div>
        </form>

        <div v-else class="space-y-3">
          <p class="rounded-xl border border-[var(--border-card)] bg-[var(--surface-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--text-main)]">
            {{ seedRevealText }}
          </p>
          <button
            type="button"
            class="btn-cobalt w-full rounded-xl py-2 text-xs font-bold"
            @click="closeSeedReveal"
          >
            {{ t('close') }}
          </button>
        </div>
      </div>
    </dialog>

    <!-- Wipe Modal -->
    <dialog ref="wipeDialogRef" aria-labelledby="ext-wipe-title" @close="onWipeClose">
      <div class="space-y-3">
        <div class="flex items-center gap-2 text-[var(--status-danger)]">
          <AlertTriangle class="h-5 w-5 shrink-0" aria-hidden="true" />
          <h2 id="ext-wipe-title" class="text-base font-extrabold">
            {{ t('wipeTitle') }}
          </h2>
        </div>
        <p class="text-xs leading-relaxed text-[var(--text-muted)]">{{ t('wipeDesc') }}</p>
        <form method="dialog" class="grid grid-cols-2 gap-2 pt-1">
          <button
            value="cancel"
            autofocus
            class="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
          >
            {{ t('cancel') }}
          </button>
          <button
            value="wipe"
            class="rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white hover:bg-red-700"
          >
            {{ t('wipeConfirm') }}
          </button>
        </form>
      </div>
    </dialog>

    <!-- Toast Notification -->
    <div
      v-if="toastMsg"
      role="status"
      aria-live="polite"
      class="fixed right-3 bottom-16 z-30 max-w-[340px] break-all rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] px-3.5 py-2 font-mono text-xs font-semibold text-[var(--text-main)] shadow-xl"
    >
      {{ toastMsg }}
    </div>
  </div>
</template>
