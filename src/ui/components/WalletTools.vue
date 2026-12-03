<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy, FileKey, PenTool, Send } from 'lucide-vue-next';
import type { GlossaryLanguage } from '@kristatech/sdk';
import { translateExtUi, type ExtUiKey } from '../../core/i18n.ts';
import { sendExtMessage } from '../rpcClient.ts';
import TermDialog from './TermDialog.vue';

const props = defineProps<{
  isWatchOnly: boolean;
  lang: GlossaryLanguage;
}>();

const emit = defineEmits<{
  synced: [];
}>();

const t = (k: ExtUiKey, vars?: Record<string, string | number>) =>
  translateExtUi(props.lang, k, vars);

const msgInput = ref('');
const msgSig = ref('');
const msgStatus = ref('');
const msgErr = ref('');
const copiedSig = ref(false);

const psbtTo = ref('');
const psbtAmt = ref('');
const psbtB64 = ref('');
const psbtRawHex = ref('');
const psbtMsg = ref('');
const psbtErr = ref('');
const psbtInspectInfo = ref<{
  inputsCount: number;
  signedCount: number;
  finalizedCount: number;
  totalInputSatoshis: string | null;
  totalOutputSatoshis: string;
  feeSatoshis: string | null;
  absurdFeeWarning: boolean;
  locktime: number;
  hasNonAllSighash: boolean;
  unverifiedLegacyInputsCount: number;
  outputs: Array<{
    amountKrista: string;
    scriptType: string;
    address: string | null;
    isOwnChange: boolean;
    lockHeight: number | null;
  }>;
} | null>(null);

const signMsg = async () => {
  msgErr.value = '';
  try {
    const res = await sendExtMessage<{ address: string; signature: string }>('EXT_SIGN_MESSAGE', {
      message: msgInput.value
    });
    msgSig.value = res.signature;
    msgStatus.value = res.address;
  } catch (err) {
    msgErr.value = err instanceof Error ? err.message : String(err);
  }
};

const copySig = async () => {
  if (!msgSig.value) return;
  try {
    await navigator.clipboard.writeText(msgSig.value);
    copiedSig.value = true;
    setTimeout(() => {
      copiedSig.value = false;
    }, 1500);
  } catch {}
};

const buildPsbt = async () => {
  psbtMsg.value = '';
  psbtErr.value = '';
  try {
    const res = await sendExtMessage<{ psbtBase64: string }>('EXT_BUILD_PSBT', {
      recipientInput: psbtTo.value,
      amountStr: psbtAmt.value
    });
    psbtB64.value = res.psbtBase64;
  } catch (err) {
    psbtErr.value = err instanceof Error ? err.message : String(err);
  }
};

const inspectPsbt = async () => {
  psbtMsg.value = '';
  psbtErr.value = '';
  try {
    psbtInspectInfo.value = await sendExtMessage('EXT_INSPECT_PSBT', { base64: psbtB64.value });
  } catch (err) {
    psbtInspectInfo.value = null;
    psbtErr.value = err instanceof Error ? err.message : String(err);
  }
};

const signPsbt = async () => {
  psbtMsg.value = '';
  psbtErr.value = '';
  try {
    psbtInspectInfo.value = await sendExtMessage('EXT_INSPECT_PSBT', { base64: psbtB64.value });
    const res = await sendExtMessage<{
      psbtBase64: string;
      finalized: boolean;
      rawHex?: string;
      txid?: string;
    }>('EXT_SIGN_PSBT', { base64: psbtB64.value });
    psbtB64.value = res.psbtBase64;
    psbtRawHex.value = res.rawHex ?? '';
    psbtMsg.value = res.finalized ? `Finalized: ${res.txid}` : 'Partially signed';
  } catch (err) {
    psbtErr.value = err instanceof Error ? err.message : String(err);
  }
};

const broadcastPsbt = async () => {
  if (!psbtRawHex.value) return;
  psbtErr.value = '';
  try {
    const res = await sendExtMessage<{ txid: string }>('EXT_BROADCAST_TX', {
      rawHex: psbtRawHex.value
    });
    psbtRawHex.value = '';
    psbtMsg.value = `TXID: ${res.txid}`;
    emit('synced');
  } catch (err) {
    psbtErr.value = err instanceof Error ? err.message : String(err);
  }
};
</script>

<template>
  <div class="space-y-3">
    <!-- Message Signing -->
    <section class="card-surface space-y-2.5 p-3.5">
      <div class="flex items-center gap-2">
        <span class="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-elevated)] text-[var(--accent)]">
          <PenTool class="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <h2 class="text-xs font-extrabold tracking-wide text-[var(--text-main)] uppercase">
          {{ t('msgSignTitle') }}
        </h2>
      </div>

      <div>
        <label for="ext-tool-msg" class="visually-hidden">{{ t('msgSignTitle') }}</label>
        <textarea
          id="ext-tool-msg"
          v-model="msgInput"
          rows="2"
          class="ext-input text-xs"
          placeholder="Message to sign..."
        />
      </div>

      <button
        v-if="!isWatchOnly"
        type="button"
        class="btn-cobalt w-full rounded-xl px-3 py-2 text-xs font-bold"
        @click="signMsg"
      >
        {{ t('signBroadcast').split(' ')[0] }}
      </button>

      <p v-if="msgErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2 text-xs text-[var(--status-danger)]">
        {{ msgErr }}
      </p>

      <div v-if="msgSig" class="card-subtle space-y-1 p-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="truncate font-mono text-[10px] font-semibold text-[var(--accent)]">
            {{ msgStatus }}
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded border border-[var(--border-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-main)]"
            @click="copySig"
          >
            <Check v-if="copiedSig" class="h-3 w-3 text-[var(--status-ok)]" aria-hidden="true" />
            <Copy v-else class="h-3 w-3" aria-hidden="true" />
            <span>{{ copiedSig ? t('copied') : t('copy') }}</span>
          </button>
        </div>
        <p class="break-all font-mono text-[11px] text-[var(--text-main)]">{{ msgSig }}</p>
      </div>
    </section>

    <!-- BIP174 PSBT Workbench -->
    <section class="card-surface space-y-2.5 p-3.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-elevated)] text-[var(--accent-coral)]">
            <FileKey class="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <h2 class="text-xs font-extrabold tracking-wide text-[var(--text-main)] uppercase">
            {{ t('psbtTitle') }}
          </h2>
        </div>
        <TermDialog term-id="psbt" :lang="lang" :close-label="t('close')" />
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label for="ext-psbt-to" class="visually-hidden">{{ t('recipient') }}</label>
          <input
            id="ext-psbt-to"
            v-model="psbtTo"
            type="text"
            placeholder="KT... / kt1q... / kt1p..."
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            class="ext-input font-mono text-xs"
          />
        </div>
        <div>
          <label for="ext-psbt-amt" class="visually-hidden">{{ t('amount') }}</label>
          <input
            id="ext-psbt-amt"
            v-model="psbtAmt"
            type="text"
            inputmode="decimal"
            placeholder="Amount"
            class="ext-input font-mono text-xs"
          />
        </div>
      </div>

      <button
        type="button"
        class="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-main)] transition-colors hover:border-[var(--accent)]"
        @click="buildPsbt"
      >
        Build Unsigned PSBT
      </button>

      <div>
        <label for="ext-psbt-b64" class="visually-hidden">PSBT Base64</label>
        <textarea
          id="ext-psbt-b64"
          v-model="psbtB64"
          rows="2"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          class="ext-input font-mono text-[11px]"
          placeholder="PSBT base64..."
        />
      </div>

      <div class="flex gap-2">
        <button
          type="button"
          class="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-bold text-[var(--text-main)]"
          @click="inspectPsbt"
        >
          Inspect
        </button>
        <button
          v-if="!isWatchOnly"
          type="button"
          class="btn-cobalt flex-1 rounded-xl px-3 py-2 text-xs font-bold"
          @click="signPsbt"
        >
          Sign PSBT
        </button>
        <button
          v-if="psbtRawHex"
          type="button"
          class="btn-coral inline-flex flex-1 items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-bold"
          @click="broadcastPsbt"
        >
          <Send class="h-3.5 w-3.5" aria-hidden="true" />
          <span>Broadcast</span>
        </button>
      </div>

      <div v-if="psbtInspectInfo" class="card-subtle space-y-1.5 p-2.5 font-mono text-[11px]">
        <div class="flex flex-wrap justify-between gap-2 text-[var(--text-secondary)]">
          <span>In: {{ psbtInspectInfo.inputsCount }} · Signed: {{ psbtInspectInfo.signedCount }}</span>
          <span v-if="psbtInspectInfo.feeSatoshis">
            Fee: {{ (Number(psbtInspectInfo.feeSatoshis) / 1e8).toFixed(8) }} KRISTA
          </span>
        </div>
        <p v-if="psbtInspectInfo.hasNonAllSighash" class="font-sans text-[11px] font-bold text-[var(--status-danger)]">
          Warning: Non-ALL sighash detected; signing blocked by default.
        </p>
        <p v-if="psbtInspectInfo.absurdFeeWarning" class="font-sans text-[11px] font-bold text-[var(--status-danger)]">
          Warning: Abnormally high PSBT fee detected.
        </p>
        <div
          v-for="(out, idx) in psbtInspectInfo.outputs"
          :key="idx"
          class="rounded border border-[var(--border-card)] bg-[var(--surface-card)] px-2 py-1"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-[var(--text-main)]">{{ out.amountKrista }} KRISTA</span>
            <span class="text-[10px] text-[var(--accent)]">
              {{ out.isOwnChange ? 'CHANGE · ' : '' }}{{ out.scriptType }}
            </span>
          </div>
          <div v-if="out.address" class="break-all text-[10px] text-[var(--text-muted)]">
            → {{ out.address }}
          </div>
        </div>
      </div>

      <p v-if="psbtErr" role="alert" class="rounded-lg bg-[var(--status-danger-bg)] p-2 text-xs text-[var(--status-danger)]">
        {{ psbtErr }}
      </p>
      <p v-if="psbtMsg" class="card-subtle break-all p-2.5 font-mono text-[11px] text-[var(--text-main)]">
        {{ psbtMsg }}
      </p>
    </section>
  </div>
</template>
