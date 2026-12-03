import {
  ElectrumWsTransport,
  ExplorerRestTransport,
  FailoverTransport,
  HDWallet,
  addressToScriptPubKey,
  bip38Decrypt,
  buildAndSignTransaction,
  buildCltvTimelockScript,
  buildP2pkhScript,
  bytesToHex,
  classifyScriptPubKey,
  createPsbt,
  decodeAddress,
  decodePsbt,
  decodeWif,
  decryptVault,
  deriveP2pkhFromAccountXprv,
  derivePubkeyHash,
  deriveTaprootFromAccountXprv,
  deriveWatchOnlyP2pkh,
  encodePsbtBase64,
  encodeWif,
  encryptVault,
  estimateMinRelayFee,
  extractTransactionFromPsbt,
  finalizePsbt,
  generateMnemonic,
  getNetwork,
  getPsbtInputUtxo,
  getTxid,
  hexToBytes,
  inspectPsbtSummary,
  isLoopbackHost,
  kristaToSatoshis,
  parsePaymentUri,
  partitionUtxos,
  pubkeyHashToAddress,
  sanitizeExplorerBrowserUrl,
  satoshisToKrista,
  scriptToScripthash,
  selectUtxosLargestFirst,
  serializeTransaction,
  signMessage,
  signPsbtInput,
  utf8ToBytes,
  validateElectrumUrl,
  validateExplorerApiUrl,
  validateMnemonic,
  verifyMerkleProof,
  verifyMessage,
  verifyUtxoAgainstRawTx,
  zeroBytes,
  type AddressHistoryItem,
  type GlossaryLanguage,
  type LightWalletTransport,
  type NetworkId,
  type SignableUtxo,
  type Transaction,
  type TransactionDestination,
  type Utxo
} from '@kristatech/sdk';
import { sanitizeGlossaryLanguage } from './i18n.ts';
import type { ExtensionStorage } from './storage.ts';
import {
  DappRpcError,
  type ApprovalMethod,
  type CachedBalanceSnapshot,
  type ConnectedSiteRecord,
  type ExtNetworkEndpoints,
  type ExtUiState,
  type PendingApprovalRequest,
  type SerializedUtxo,
  type SessionKeyMaterial,
  type SessionUnlockedRecord,
  type SpvVerificationRecord,
  type StoredExtWalletProfile,
  type ThemePref,
  type VaultSecretPayload
} from './types.ts';

export const DEFAULT_EXT_ENDPOINTS: Readonly<Record<NetworkId, ExtNetworkEndpoints>> = Object.freeze({
  mainnet: Object.freeze({
    electrumUrls: ['wss://electrum.kristalteknoloji.com'],
    explorerUrl: 'https://explorer.kristalteknoloji.com',
    explorerBrowserUrl: 'https://explorer.kristalteknoloji.com'
  }),
  testnet: Object.freeze({
    electrumUrls: ['wss://testnet-electrum.kristalteknoloji.com'],
    explorerUrl: 'https://testnet-explorer.kristalteknoloji.com/api',
    explorerBrowserUrl: 'https://testnet-explorer.kristalteknoloji.com'
  }),
  regtest: Object.freeze({
    electrumUrls: ['ws://127.0.0.1:50003'],
    explorerUrl: 'http://127.0.0.1:27799/api',
    explorerBrowserUrl: 'http://127.0.0.1:27799'
  })
});

const K_PROFILE = 'ext_wallet_profile';
const K_SNAPSHOT = 'ext_balance_snapshot';
const K_SPV = 'ext_spv_results';
const K_CONNECTED = 'ext_connected_sites';
const K_SETTINGS = 'ext_settings';
const K_SESSION = 'ext_session_unlocked';
const K_APPROVALS = 'ext_pending_approvals';
const K_UNLOCK_GUARD = 'ext_unlock_guard';

const APPROVAL_TTL_MS = 10 * 60_000;
const MAX_PENDING_TOTAL = 10;
const MAX_PENDING_PER_ORIGIN = 3;
const MAX_SIGN_MESSAGE_CHARS = 16_384;
const UNLOCK_BACKOFF_MS = [0, 0, 0, 2000, 5000, 15_000, 30_000, 60_000] as const;

interface StoredSettings {
  locale: GlossaryLanguage;
  theme: ThemePref;
  autoLockMinutes: number;
}

interface DerivedKeyMaterial {
  privateKey: Uint8Array;
  address: string;
  pubkeyHashHex?: string;
  scriptHex: string;
  isTaproot: boolean;
}

interface ActiveKeyContext {
  list: DerivedKeyMaterial[];
  primaryAddress: string;
  primaryTaprootAddress?: string;
  wipe: () => void;
}

export interface ExtensionControllerHooks {
  onScheduleAutoLock?: (minutes: number) => Promise<void> | void;
  onClearAutoLock?: () => Promise<void> | void;
  onOpenApprovalWindow?: (req: PendingApprovalRequest) => Promise<number | undefined> | number | undefined;
  onApprovalChanged?: (pendingCount: number) => Promise<void> | void;
  onDappEvent?: (evt: {
    event: 'accountsChanged' | 'networkChanged' | 'disconnect';
    data: unknown;
    targetOrigin?: string;
  }) => Promise<void> | void;
}

function randomIdHex(bytesLen = 8): string {
  const b = new Uint8Array(bytesLen);
  globalThis.crypto.getRandomValues(b);
  return bytesToHex(b);
}

function assertValidPassword(pw: string): void {
  if (typeof pw !== 'string' || pw.length < 8) {
    throw new Error('Wallet password must be at least 8 characters');
  }
}

function deserializeUtxos(list: ReadonlyArray<SerializedUtxo>): Utxo[] {
  return list.map((u) => ({
    txid: u.txid,
    vout: u.vout,
    satoshis: BigInt(u.satoshis),
    scriptPubKey: hexToBytes(u.scriptHex),
    scriptType: u.scriptType,
    address: u.address,
    blockHeight: u.blockHeight ?? null,
    confirmations: u.confirmations,
    lockHeight: u.lockHeight ?? null,
    isCoinbase: u.isCoinbase,
    isCoinstake: u.isCoinstake
  }));
}

function sanitizeEndpoints(endpoints: ExtNetworkEndpoints, network: NetworkId): ExtNetworkEndpoints {
  const electrumUrls = (endpoints.electrumUrls ?? [])
    .map((u) => u.trim())
    .filter(Boolean)
    .map((u) => validateElectrumUrl(u, network));
  const rawExplorerApi = endpoints.explorerUrl?.trim() ?? '';
  const explorerUrl = rawExplorerApi ? validateExplorerApiUrl(rawExplorerApi, network) : undefined;
  const rawBrowser = endpoints.explorerBrowserUrl?.trim() ?? '';
  const explorerBrowserUrl = sanitizeExplorerBrowserUrl(rawBrowser, network);
  if (rawBrowser && !explorerBrowserUrl) {
    throw new Error(`Invalid explorer browser URL on ${network}: must use https://`);
  }
  if (electrumUrls.length === 0 && !explorerUrl) {
    throw new Error('Configure at least one Electrum WebSocket URL or Explorer API URL');
  }
  return {
    electrumUrls,
    explorerUrl,
    explorerBrowserUrl
  };
}

function toSessionKeyMaterial(payload: VaultSecretPayload, network: NetworkId): SessionKeyMaterial {
  if (payload.kind === 'hd') {
    const hd = HDWallet.fromMnemonic(payload.mnemonic, network, payload.passphrase);
    try {
      return {
        kind: 'hd_session',
        p2pkhAccountXprv: hd.getAccountXprv(0, 44),
        taprootAccountXprv: hd.getAccountXprv(0, 86)
      };
    } finally {
      hd.wipe();
    }
  }
  return {
    kind: 'wif',
    privateKeyHex: payload.privateKeyHex,
    compressed: payload.compressed
  };
}

function openKeyContext(
  payload: SessionKeyMaterial,
  network: NetworkId,
  receiveCount: number,
  taprootCount: number
): ActiveKeyContext {
  const list: DerivedKeyMaterial[] = [];

  if (payload.kind === 'hd_session') {
    const pCount = Math.max(1, receiveCount);
    const tCount = Math.max(1, taprootCount);

    for (let i = 0; i < pCount; i++) {
      const k = deriveP2pkhFromAccountXprv(payload.p2pkhAccountXprv, i, 0, network);
      list.push({
        privateKey: k.privateKey,
        address: k.address,
        pubkeyHashHex: bytesToHex(k.pubkeyHash),
        scriptHex: bytesToHex(k.scriptPubKey),
        isTaproot: false
      });
    }
    for (let i = 0; i < tCount; i++) {
      const t = deriveTaprootFromAccountXprv(payload.taprootAccountXprv, i, 0, network);
      zeroBytes(t.tweakedPrivateKey);
      list.push({
        privateKey: t.privateKey,
        address: t.address,
        scriptHex: bytesToHex(t.scriptPubKey),
        isTaproot: true
      });
    }

    const p0 = list[0]!.address;
    const t0 = list[pCount]?.address;

    return {
      list,
      primaryAddress: p0,
      primaryTaprootAddress: t0,
      wipe: () => {
        for (const item of list) zeroBytes(item.privateKey);
      }
    };
  }

  const priv = hexToBytes(payload.privateKeyHex);
  const pkh = derivePubkeyHash(priv);
  const spk = buildP2pkhScript(pkh);
  const address = pubkeyHashToAddress(pkh, network);
  list.push({
    privateKey: priv,
    address,
    pubkeyHashHex: bytesToHex(pkh),
    scriptHex: bytesToHex(spk),
    isTaproot: false
  });

  return {
    list,
    primaryAddress: address,
    wipe: () => {
      for (const item of list) zeroBytes(item.privateKey);
    }
  };
}

export class ExtensionController {
  private readonly storage: ExtensionStorage;
  private readonly hooks: ExtensionControllerHooks;
  private readonly waiters = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();

  constructor(storage: ExtensionStorage, hooks: ExtensionControllerHooks = {}) {
    this.storage = storage;
    this.hooks = hooks;
  }

  private async getSettings(): Promise<StoredSettings> {
    const res = await this.storage.local.get<{ [K_SETTINGS]?: Partial<StoredSettings> }>([K_SETTINGS]);
    const saved = res[K_SETTINGS] ?? {};
    return {
      locale: sanitizeGlossaryLanguage(saved.locale, 'en'),
      theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'system',
      autoLockMinutes:
        typeof saved.autoLockMinutes === 'number' &&
        saved.autoLockMinutes >= 1 &&
        saved.autoLockMinutes <= 120
          ? saved.autoLockMinutes
          : 15
    };
  }

  private async getProfile(): Promise<StoredExtWalletProfile | null> {
    const res = await this.storage.local.get<{ [K_PROFILE]?: StoredExtWalletProfile }>([K_PROFILE]);
    return res[K_PROFILE] ?? null;
  }

  private async getSession(): Promise<SessionUnlockedRecord | null> {
    const res = await this.storage.session.get<{ [K_SESSION]?: SessionUnlockedRecord }>([K_SESSION]);
    return res[K_SESSION] ?? null;
  }

  private async getConnectedSites(): Promise<ConnectedSiteRecord[]> {
    const res = await this.storage.local.get<{ [K_CONNECTED]?: ConnectedSiteRecord[] }>([K_CONNECTED]);
    return Array.isArray(res[K_CONNECTED]) ? res[K_CONNECTED] : [];
  }

  private async getPendingApprovals(): Promise<PendingApprovalRequest[]> {
    const res = await this.storage.session.get<{ [K_APPROVALS]?: PendingApprovalRequest[] }>([
      K_APPROVALS
    ]);
    return Array.isArray(res[K_APPROVALS]) ? res[K_APPROVALS] : [];
  }

  private async getCachedSnapshot(): Promise<CachedBalanceSnapshot | null> {
    const res = await this.storage.local.get<{ [K_SNAPSHOT]?: CachedBalanceSnapshot }>([K_SNAPSHOT]);
    return res[K_SNAPSHOT] ?? null;
  }

  private async getSpvMap(): Promise<Record<string, SpvVerificationRecord>> {
    const res = await this.storage.local.get<{ [K_SPV]?: Record<string, SpvVerificationRecord> }>([
      K_SPV
    ]);
    return res[K_SPV] ?? {};
  }

  async getState(): Promise<ExtUiState> {
    const [profile, sess, snapshot, spvResults, connectedSites, pendingApprovals, settings] =
      await Promise.all([
        this.getProfile(),
        this.getSession(),
        this.getCachedSnapshot(),
        this.getSpvMap(),
        this.getConnectedSites(),
        this.getPendingApprovals(),
        this.getSettings()
      ]);

    const isWatchOnly = profile?.mode === 'watch_only';
    const isUnlocked = Boolean(
      profile && (isWatchOnly || (sess && sess.profileId === profile.id))
    );

    const safeProfile = profile
      ? {
          version: profile.version,
          id: profile.id,
          label: profile.label,
          network: profile.network,
          mode: profile.mode,
          watchOnly: profile.watchOnly,
          receiveCount: profile.receiveCount,
          taprootCount: profile.taprootCount,
          publicAddresses: profile.publicAddresses,
          endpoints: profile.endpoints,
          createdAt: profile.createdAt
        }
      : null;

    return {
      hasWallet: Boolean(profile),
      isUnlocked,
      isWatchOnly,
      profile: safeProfile,
      snapshot,
      spvResults,
      connectedSites,
      pendingApprovals,
      locale: settings.locale,
      theme: settings.theme,
      autoLockMinutes: settings.autoLockMinutes
    };
  }

  private createTransportBundle(profile: StoredExtWalletProfile): {
    failover: FailoverTransport;
    electrums: ElectrumWsTransport[];
  } {
    const electrums: ElectrumWsTransport[] = [];
    const list: LightWalletTransport[] = [];
    for (const url of profile.endpoints.electrumUrls) {
      const clean = url.trim();
      if (!clean) continue;
      const ws = new ElectrumWsTransport({ url: clean, network: profile.network, timeoutMs: 25_000 });
      electrums.push(ws);
      list.push(ws);
    }
    if (profile.endpoints.explorerUrl?.trim()) {
      list.push(
        new ExplorerRestTransport({
          baseUrl: profile.endpoints.explorerUrl.trim(),
          network: profile.network
        })
      );
    }
    if (list.length === 0) {
      throw new Error('No Electrum or Explorer endpoints configured');
    }
    return { failover: new FailoverTransport(list), electrums };
  }

  private resolveTrackedAddresses(profile: StoredExtWalletProfile): string[] {
    if (profile.mode === 'watch_only' && profile.watchOnly?.kind === 'xpub') {
      const addrs: string[] = [];
      for (let i = 0; i < Math.max(1, profile.receiveCount); i++) {
        addrs.push(deriveWatchOnlyP2pkh(profile.watchOnly.xpub, i, 0, profile.network).address);
      }
      return addrs;
    }
    return [...new Set([...profile.publicAddresses.p2pkh, ...profile.publicAddresses.taproot])];
  }

  async createHdWallet(params: {
    label?: string;
    password: string;
    network?: NetworkId;
    wordCount?: 12 | 24;
    passphrase?: string;
    endpoints?: ExtNetworkEndpoints;
  }): Promise<{ mnemonic: string; state: ExtUiState }> {
    assertValidPassword(params.password);
    const network = params.network ?? 'mainnet';
    const mnemonic = generateMnemonic(params.wordCount ?? 12);
    const payload: VaultSecretPayload = {
      kind: 'hd',
      mnemonic,
      passphrase: params.passphrase ?? ''
    };
    const vault = await encryptVault(JSON.stringify(payload), params.password);
    const id = randomIdHex(8);
    const endpoints = sanitizeEndpoints(params.endpoints ?? DEFAULT_EXT_ENDPOINTS[network], network);
    const sessionKey = toSessionKeyMaterial(payload, network);
    const ctx = openKeyContext(sessionKey, network, 1, 1);

    try {
      const profile: StoredExtWalletProfile = {
        version: 1,
        id,
        label: params.label?.trim() || 'KRISTA Wallet',
        network,
        mode: 'hd',
        vault,
        receiveCount: 1,
        taprootCount: 1,
        publicAddresses: {
          p2pkh: [ctx.primaryAddress],
          taproot: ctx.primaryTaprootAddress ? [ctx.primaryTaprootAddress] : []
        },
        endpoints,
        createdAt: new Date().toISOString()
      };

      const settings = await this.getSettings();
      await this.storage.local.set({
        [K_PROFILE]: profile,
        [K_CONNECTED]: [],
        [K_SPV]: {}
      });
      await this.storage.local.remove(K_SNAPSHOT);
      await this.storage.session.remove(K_UNLOCK_GUARD);
      await this.storage.session.set({
        [K_SESSION]: {
          profileId: id,
          network,
          payload: sessionKey,
          unlockedAt: Date.now()
        } satisfies SessionUnlockedRecord
      });
      await this.hooks.onScheduleAutoLock?.(settings.autoLockMinutes);
      return { mnemonic, state: await this.getState() };
    } finally {
      ctx.wipe();
    }
  }

  async restoreMnemonic(params: {
    label?: string;
    mnemonic: string;
    passphrase?: string;
    password: string;
    network?: NetworkId;
    endpoints?: ExtNetworkEndpoints;
  }): Promise<ExtUiState> {
    assertValidPassword(params.password);
    const normalized = params.mnemonic.trim().replace(/\s+/g, ' ');
    if (!validateMnemonic(normalized)) {
      throw new Error('Invalid BIP39 recovery phrase');
    }
    const network = params.network ?? 'mainnet';
    const payload: VaultSecretPayload = {
      kind: 'hd',
      mnemonic: normalized,
      passphrase: params.passphrase ?? ''
    };
    const vault = await encryptVault(JSON.stringify(payload), params.password);
    const id = randomIdHex(8);
    const endpoints = sanitizeEndpoints(params.endpoints ?? DEFAULT_EXT_ENDPOINTS[network], network);
    const sessionKey = toSessionKeyMaterial(payload, network);
    const ctx = openKeyContext(sessionKey, network, 1, 1);

    try {
      const profile: StoredExtWalletProfile = {
        version: 1,
        id,
        label: params.label?.trim() || 'Restored KRISTA Wallet',
        network,
        mode: 'hd',
        vault,
        receiveCount: 1,
        taprootCount: 1,
        publicAddresses: {
          p2pkh: [ctx.primaryAddress],
          taproot: ctx.primaryTaprootAddress ? [ctx.primaryTaprootAddress] : []
        },
        endpoints,
        createdAt: new Date().toISOString()
      };

      const settings = await this.getSettings();
      await this.storage.local.set({
        [K_PROFILE]: profile,
        [K_CONNECTED]: [],
        [K_SPV]: {}
      });
      await this.storage.local.remove(K_SNAPSHOT);
      await this.storage.session.remove(K_UNLOCK_GUARD);
      await this.storage.session.set({
        [K_SESSION]: {
          profileId: id,
          network,
          payload: sessionKey,
          unlockedAt: Date.now()
        } satisfies SessionUnlockedRecord
      });
      await this.hooks.onScheduleAutoLock?.(settings.autoLockMinutes);
      return this.getState();
    } finally {
      ctx.wipe();
    }
  }

  async restoreKey(params: {
    label?: string;
    keyInput: string;
    bip38Passphrase?: string;
    password: string;
    network?: NetworkId;
    endpoints?: ExtNetworkEndpoints;
  }): Promise<ExtUiState> {
    assertValidPassword(params.password);
    const network = params.network ?? 'mainnet';
    const clean = params.keyInput.trim();
    let priv: Uint8Array;
    let compressed = true;

    if (clean.startsWith('6P')) {
      if (!params.bip38Passphrase) {
        throw new Error('BIP38 passphrase required for 6P keys');
      }
      const dec = bip38Decrypt(clean, params.bip38Passphrase, network);
      priv = dec.privateKey;
      compressed = dec.compressed;
    } else {
      const dec = decodeWif(clean, network);
      priv = dec.privateKey;
      compressed = dec.compressed;
    }

    const payload: VaultSecretPayload = {
      kind: 'wif',
      privateKeyHex: bytesToHex(priv),
      compressed
    };
    zeroBytes(priv);

    const vault = await encryptVault(JSON.stringify(payload), params.password);
    const id = randomIdHex(8);
    const endpoints = sanitizeEndpoints(params.endpoints ?? DEFAULT_EXT_ENDPOINTS[network], network);
    const sessionKey = toSessionKeyMaterial(payload, network);
    const ctx = openKeyContext(sessionKey, network, 1, 0);

    try {
      const profile: StoredExtWalletProfile = {
        version: 1,
        id,
        label: params.label?.trim() || 'Imported Key Wallet',
        network,
        mode: 'wif',
        vault,
        receiveCount: 1,
        taprootCount: 0,
        publicAddresses: {
          p2pkh: [ctx.primaryAddress],
          taproot: []
        },
        endpoints,
        createdAt: new Date().toISOString()
      };

      const settings = await this.getSettings();
      await this.storage.local.set({
        [K_PROFILE]: profile,
        [K_CONNECTED]: [],
        [K_SPV]: {}
      });
      await this.storage.local.remove(K_SNAPSHOT);
      await this.storage.session.remove(K_UNLOCK_GUARD);
      await this.storage.session.set({
        [K_SESSION]: {
          profileId: id,
          network,
          payload: sessionKey,
          unlockedAt: Date.now()
        } satisfies SessionUnlockedRecord
      });
      await this.hooks.onScheduleAutoLock?.(settings.autoLockMinutes);
      return this.getState();
    } finally {
      ctx.wipe();
    }
  }

  async createWatchOnly(params: {
    label?: string;
    input: string;
    network?: NetworkId;
    endpoints?: ExtNetworkEndpoints;
  }): Promise<ExtUiState> {
    const network = params.network ?? 'mainnet';
    const trimmed = params.input.trim();
    if (!trimmed) {
      throw new Error('Provide an extended public key or KRISTA address(es)');
    }

    let watchOnly: StoredExtWalletProfile['watchOnly'];
    let p2pkh: string[] = [];
    const taproot: string[] = [];

    if (!/[\s,;]/.test(trimmed) && trimmed.length >= 80) {
      try {
        const d = deriveWatchOnlyP2pkh(trimmed, 0, 0, network);
        watchOnly = { kind: 'xpub', xpub: trimmed };
        p2pkh = [d.address];
      } catch {
        watchOnly = undefined;
      }
    }

    if (!watchOnly) {
      const parts = trimmed
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const validAddrs: string[] = [];
      for (const addr of parts) {
        const dec = decodeAddress(addr, network);
        if (dec.type === 'p2tr') {
          if (!taproot.includes(dec.address)) taproot.push(dec.address);
        } else {
          if (!p2pkh.includes(dec.address)) p2pkh.push(dec.address);
        }
        validAddrs.push(dec.address);
      }
      if (validAddrs.length === 0) {
        throw new Error('No valid KRISTA addresses found');
      }
      watchOnly = { kind: 'addresses', addresses: validAddrs };
    }

    const endpoints = sanitizeEndpoints(params.endpoints ?? DEFAULT_EXT_ENDPOINTS[network], network);

    const profile: StoredExtWalletProfile = {
      version: 1,
      id: randomIdHex(8),
      label: params.label?.trim() || 'Watch-Only Wallet',
      network,
      mode: 'watch_only',
      watchOnly,
      receiveCount: Math.max(1, p2pkh.length),
      taprootCount: taproot.length,
      publicAddresses: { p2pkh, taproot },
      endpoints,
      createdAt: new Date().toISOString()
    };

    await this.storage.local.set({
      [K_PROFILE]: profile,
      [K_CONNECTED]: [],
      [K_SPV]: {}
    });
    await this.storage.local.remove(K_SNAPSHOT);
    await this.storage.session.remove([K_SESSION, K_UNLOCK_GUARD]);
    return this.getState();
  }

  async unlock(password: string): Promise<ExtUiState> {
    const profile = await this.getProfile();
    if (!profile || profile.mode === 'watch_only' || !profile.vault) {
      throw new Error('No encrypted wallet to unlock');
    }

    const guardRes = await this.storage.session.get<{
      [K_UNLOCK_GUARD]?: { fails: number; blockedUntil: number };
    }>([K_UNLOCK_GUARD]);
    const guard = guardRes[K_UNLOCK_GUARD] ?? { fails: 0, blockedUntil: 0 };
    if (guard.blockedUntil > Date.now()) {
      const waitSec = Math.max(1, Math.ceil((guard.blockedUntil - Date.now()) / 1000));
      throw new Error(`Too many failed unlock attempts. Wait ${waitSec}s before trying again.`);
    }

    let jsonText: string;
    try {
      jsonText = await decryptVault(profile.vault, password);
    } catch (err) {
      const nextFails = guard.fails + 1;
      const delayMs =
        UNLOCK_BACKOFF_MS[Math.min(nextFails, UNLOCK_BACKOFF_MS.length - 1)] ?? 60_000;
      await this.storage.session.set({
        [K_UNLOCK_GUARD]: {
          fails: nextFails,
          blockedUntil: delayMs > 0 ? Date.now() + delayMs : 0
        }
      });
      throw err;
    }

    await this.storage.session.remove(K_UNLOCK_GUARD);
    const payload = JSON.parse(jsonText) as VaultSecretPayload;
    const sessionKey = toSessionKeyMaterial(payload, profile.network);
    const settings = await this.getSettings();

    // Ensure tracked addresses match the active network (e.g. after switching networks while locked)
    const ctx = openKeyContext(sessionKey, profile.network, profile.receiveCount, profile.taprootCount);
    try {
      const nextP2pkh = ctx.list.filter((k) => !k.isTaproot).map((k) => k.address);
      const nextTaproot =
        profile.mode === 'hd' ? ctx.list.filter((k) => k.isTaproot).map((k) => k.address) : [];
      if (
        JSON.stringify(nextP2pkh) !== JSON.stringify(profile.publicAddresses.p2pkh) ||
        JSON.stringify(nextTaproot) !== JSON.stringify(profile.publicAddresses.taproot)
      ) {
        await this.storage.local.set({
          [K_PROFILE]: {
            ...profile,
            publicAddresses: { p2pkh: nextP2pkh, taproot: nextTaproot }
          } satisfies StoredExtWalletProfile
        });
      }
    } finally {
      ctx.wipe();
    }

    await this.storage.session.set({
      [K_SESSION]: {
        profileId: profile.id,
        network: profile.network,
        payload: sessionKey,
        unlockedAt: Date.now()
      } satisfies SessionUnlockedRecord
    });
    await this.hooks.onScheduleAutoLock?.(settings.autoLockMinutes);
    return this.getState();
  }

  async lock(): Promise<ExtUiState> {
    await this.storage.session.remove(K_SESSION);
    await this.hooks.onClearAutoLock?.();
    await this.hooks.onDappEvent?.({ event: 'accountsChanged', data: [] });
    return this.getState();
  }

  async touchAutoLock(): Promise<void> {
    const sess = await this.getSession();
    if (!sess) return;
    const settings = await this.getSettings();
    await this.hooks.onScheduleAutoLock?.(settings.autoLockMinutes);
  }

  async wipeWallet(): Promise<ExtUiState> {
    await this.storage.session.clear();
    await this.storage.local.remove([K_PROFILE, K_SNAPSHOT, K_SPV, K_CONNECTED]);
    await this.hooks.onClearAutoLock?.();
    await this.hooks.onApprovalChanged?.(0);
    await this.hooks.onDappEvent?.({ event: 'disconnect', data: { reason: 'wiped' } });
    return this.getState();
  }

  async revealMnemonic(password: string): Promise<string> {
    const profile = await this.getProfile();
    if (!profile || profile.mode !== 'hd' || !profile.vault) {
      throw new Error('Wallet does not contain a BIP39 mnemonic phrase');
    }
    const jsonText = await decryptVault(profile.vault, password);
    const payload = JSON.parse(jsonText) as VaultSecretPayload;
    if (payload.kind !== 'hd') throw new Error('Not an HD wallet');
    return payload.mnemonic;
  }

  async exportVaultBackup(): Promise<string> {
    const profile = await this.getProfile();
    if (!profile) throw new Error('No wallet found');
    if (profile.mode !== 'watch_only') {
      const sess = await this.getSession();
      if (!sess || sess.profileId !== profile.id) {
        throw new Error('Unlock wallet before exporting vault backup');
      }
    }
    return JSON.stringify(profile, null, 2);
  }

  async addNextAddress(kind: 'p2pkh' | 'taproot'): Promise<ExtUiState> {
    const profile = await this.getProfile();
    const sess = await this.getSession();
    if (!profile) throw new Error('No wallet');

    if (profile.mode === 'watch_only') {
      if (profile.watchOnly?.kind !== 'xpub' || kind !== 'p2pkh') {
        throw new Error('Watch-only address derivation requires an xpub');
      }
      const nextCount = profile.receiveCount + 1;
      const derived = deriveWatchOnlyP2pkh(profile.watchOnly.xpub, nextCount - 1, 0, profile.network);
      const updated: StoredExtWalletProfile = {
        ...profile,
        receiveCount: nextCount,
        publicAddresses: {
          p2pkh: [...profile.publicAddresses.p2pkh, derived.address],
          taproot: profile.publicAddresses.taproot
        }
      };
      await this.storage.local.set({ [K_PROFILE]: updated });
      return this.getState();
    }

    if (!sess || sess.profileId !== profile.id || profile.mode !== 'hd') {
      throw new Error('Unlock HD wallet first');
    }

    const nextRecv = kind === 'p2pkh' ? profile.receiveCount + 1 : profile.receiveCount;
    const nextTap = kind === 'taproot' ? profile.taprootCount + 1 : profile.taprootCount;
    const ctx = openKeyContext(sess.payload, profile.network, nextRecv, nextTap);
    try {
      const p2pkh = ctx.list.filter((k) => !k.isTaproot).map((k) => k.address);
      const taproot = ctx.list.filter((k) => k.isTaproot).map((k) => k.address);
      const updated: StoredExtWalletProfile = {
        ...profile,
        receiveCount: nextRecv,
        taprootCount: nextTap,
        publicAddresses: { p2pkh, taproot }
      };
      await this.storage.local.set({ [K_PROFILE]: updated });
      return this.getState();
    } finally {
      ctx.wipe();
    }
  }

  async updateSettings(params: {
    locale?: GlossaryLanguage;
    theme?: ThemePref;
    autoLockMinutes?: number;
    network?: NetworkId;
    endpoints?: ExtNetworkEndpoints;
  }): Promise<ExtUiState> {
    const prevSettings = await this.getSettings();
    const nextSettings: StoredSettings = {
      locale: params.locale !== undefined ? sanitizeGlossaryLanguage(params.locale, 'en') : prevSettings.locale,
      theme:
        params.theme === 'system' || params.theme === 'light' || params.theme === 'dark'
          ? params.theme
          : prevSettings.theme,
      autoLockMinutes:
        params.autoLockMinutes !== undefined
          ? Math.max(1, Math.min(120, Math.round(params.autoLockMinutes)))
          : prevSettings.autoLockMinutes
    };
    await this.storage.local.set({ [K_SETTINGS]: nextSettings });

    if (params.network !== undefined || params.endpoints !== undefined) {
      const profile = await this.getProfile();
      if (profile) {
        const targetNet = params.network ?? profile.network;
        const nextEndpoints = params.endpoints
          ? sanitizeEndpoints(params.endpoints, targetNet)
          : profile.endpoints;
        const networkChanged = targetNet !== profile.network;
        let nextAddrs = profile.publicAddresses;

        if (networkChanged) {
          if (profile.mode === 'watch_only' && profile.watchOnly?.kind === 'xpub') {
            const p2pkh: string[] = [];
            for (let i = 0; i < Math.max(1, profile.receiveCount); i++) {
              p2pkh.push(deriveWatchOnlyP2pkh(profile.watchOnly.xpub, i, 0, targetNet).address);
            }
            nextAddrs = { p2pkh, taproot: [] };
          } else if (profile.mode !== 'watch_only') {
            // Lock session on network change so BIP39 passphrase is preserved and keys re-derive cleanly on unlock
            await this.storage.session.remove(K_SESSION);
            await this.hooks.onClearAutoLock?.();
            await this.hooks.onDappEvent?.({ event: 'accountsChanged', data: [] });
          }
        }

        const updatedProfile: StoredExtWalletProfile = {
          ...profile,
          network: targetNet,
          publicAddresses: nextAddrs,
          endpoints: nextEndpoints
        };
        await this.storage.local.set({ [K_PROFILE]: updatedProfile });
        await this.storage.local.remove(K_SNAPSHOT);
        if (networkChanged) {
          await this.hooks.onDappEvent?.({ event: 'networkChanged', data: targetNet });
        }
      }
    }

    await this.touchAutoLock();
    return this.getState();
  }

  async syncBalance(): Promise<CachedBalanceSnapshot> {
    const profile = await this.getProfile();
    if (!profile) throw new Error('No wallet configured');
    const addrs = this.resolveTrackedAddresses(profile);
    const { failover } = this.createTransportBundle(profile);

    try {
      const [tip, fees] = await Promise.all([failover.getTip(), failover.estimateFee()]);
      const perAddr = await Promise.all(
        addrs.map(async (addr) => {
          const [bal, utxos, history] = await Promise.all([
            failover.getBalance(addr),
            failover.listUnspent(addr),
            failover.getHistory(addr)
          ]);
          return { bal, utxos, history };
        })
      );

      const utxoMap = new Map<string, Utxo>();
      let unconfirmedDelta = 0n;
      for (const r of perAddr) {
        unconfirmedDelta += r.bal.unconfirmedSatoshis;
        for (const u of r.utxos) {
          utxoMap.set(`${u.txid}:${u.vout}`, u);
        }
      }
      const allUtxos = [...utxoMap.values()].sort((a, b) => {
        const ha = a.blockHeight ?? Number.MAX_SAFE_INTEGER;
        const hb = b.blockHeight ?? Number.MAX_SAFE_INTEGER;
        return ha !== hb ? hb - ha : a.txid.localeCompare(b.txid);
      });

      const confirmedUtxos = allUtxos.filter((u) => (u.confirmations ?? 0) > 0);
      const parts = partitionUtxos(confirmedUtxos, tip.height, profile.network);
      const sum = (list: ReadonlyArray<Utxo>) => list.reduce((s, u) => s + u.satoshis, 0n);

      const spendable = sum(parts.spendable);
      const locked = sum(parts.locked);
      const immature = sum(parts.immature);
      const confirmed = spendable + locked + immature;

      const histMap = new Map<string, Omit<AddressHistoryItem, 'feeSatoshis' | 'netSatoshis'>>();
      for (const r of perAddr) {
        for (const h of r.history) {
          if (!histMap.has(h.txid)) {
            histMap.set(h.txid, {
              txid: h.txid,
              height: h.height,
              confirmations: h.confirmations,
              time: h.time ?? null,
              txType: h.txType
            });
          }
        }
      }
      const history = [...histMap.values()].sort((a, b) => {
        const ha = a.height ?? Number.MAX_SAFE_INTEGER;
        const hb = b.height ?? Number.MAX_SAFE_INTEGER;
        return ha !== hb ? hb - ha : a.txid.localeCompare(b.txid);
      });

      const snapshot: CachedBalanceSnapshot = {
        tipHeight: tip.height,
        tipHash: tip.hash,
        spendableSatoshis: spendable.toString(),
        lockedSatoshis: locked.toString(),
        immatureSatoshis: immature.toString(),
        confirmedSatoshis: confirmed.toString(),
        unconfirmedSatoshis: unconfirmedDelta.toString(),
        feeStandardSatPerKb: fees.standardSatPerKb.toString(),
        feeEconomySatPerKb: fees.economySatPerKb.toString(),
        feeFastSatPerKb: fees.fastSatPerKb.toString(),
        utxos: allUtxos.map((u) => ({
          txid: u.txid,
          vout: u.vout,
          satoshis: u.satoshis.toString(),
          scriptHex: bytesToHex(u.scriptPubKey),
          scriptType: u.scriptType,
          address: u.address,
          blockHeight: u.blockHeight ?? null,
          confirmations: u.confirmations,
          lockHeight: u.lockHeight ?? null,
          isCoinbase: u.isCoinbase,
          isCoinstake: u.isCoinstake
        })),
        history,
        syncedAt: new Date().toISOString()
      };

      await this.storage.local.set({ [K_SNAPSHOT]: snapshot });
      return snapshot;
    } finally {
      await failover.close().catch(() => {});
    }
  }

  private async requireUnlockedKeyContext(): Promise<{
    profile: StoredExtWalletProfile;
    ctx: ActiveKeyContext;
  }> {
    const profile = await this.getProfile();
    const sess = await this.getSession();
    if (!profile || profile.mode === 'watch_only') {
      throw new DappRpcError(4200, 'Wallet is watch-only or missing');
    }
    if (!sess || sess.profileId !== profile.id) {
      throw new DappRpcError(4100, 'Wallet is locked');
    }
    return {
      profile,
      ctx: openKeyContext(sess.payload, profile.network, profile.receiveCount, profile.taprootCount)
    };
  }

  private matchSignableUtxos(utxos: ReadonlyArray<Utxo>, keys: ReadonlyArray<DerivedKeyMaterial>): SignableUtxo[] {
    const byPkh = new Map<string, DerivedKeyMaterial>();
    const byScript = new Map<string, DerivedKeyMaterial>();
    const byAddr = new Map<string, DerivedKeyMaterial>();
    for (const k of keys) {
      byScript.set(k.scriptHex, k);
      byAddr.set(k.address, k);
      if (k.pubkeyHashHex) byPkh.set(k.pubkeyHashHex, k);
    }

    const res: SignableUtxo[] = [];
    for (const u of utxos) {
      const cls = classifyScriptPubKey(u.scriptPubKey);
      let match: DerivedKeyMaterial | undefined;
      if (
        (cls.type === 'pubkeyhash' ||
          cls.type === 'cltv_timelock' ||
          cls.type === 'adam_coinlock' ||
          cls.type === 'adam_powlock') &&
        cls.hash
      ) {
        match = byPkh.get(bytesToHex(cls.hash));
      } else if (cls.type === 'witness_v1_taproot') {
        match = byScript.get(bytesToHex(u.scriptPubKey));
      }
      if (!match && u.address) match = byAddr.get(u.address);
      if (match) {
        res.push({
          ...u,
          privateKey: match.privateKey,
          isTweakedKey: match.isTaproot ? false : undefined
        });
      }
    }
    return res;
  }

  async prepareSendPreview(params: {
    recipientInput: string;
    amountStr?: string;
    subtractFee?: boolean;
    feeTier?: 'economy' | 'standard' | 'fast';
    opReturnMemo?: string;
    lockHeight?: number;
  }): Promise<{
    hex: string;
    txid: string;
    destinationAddress: string;
    amountSatoshis: string;
    feeSatoshis: string;
    changeSatoshis: string;
    size: number;
    opReturn1000xWarning: boolean;
    polLockHeight: number | null;
  }> {
    const snap = await this.syncBalance();
    const { profile, ctx } = await this.requireUnlockedKeyContext();
    try {
      const rawDest = params.recipientInput.trim();
      let destAddress: string;
      let amountText = (params.amountStr ?? '').trim();
      let decoded: ReturnType<typeof decodeAddress>;

      if (/^kristatech:/i.test(rawDest)) {
        const uri = parsePaymentUri(rawDest, profile.network);
        destAddress = uri.address;
        decoded = uri.decoded;
        if (!amountText && uri.amount) amountText = uri.amount;
      } else {
        decoded = decodeAddress(rawDest, profile.network);
        destAddress = decoded.address;
      }

      if (!amountText) throw new Error('Amount is required');
      const amountSats = kristaToSatoshis(amountText);
      if (amountSats <= 0n) throw new Error('Amount must be > 0');

      let lockHeight: number | null = null;
      if (params.lockHeight !== undefined) {
        if (!Number.isInteger(params.lockHeight) || params.lockHeight <= snap.tipHeight) {
          throw new Error(
            `PoL lock height must be an integer greater than current tip (${snap.tipHeight})`
          );
        }
        lockHeight = params.lockHeight;
      }

      const dest: TransactionDestination = lockHeight
        ? (() => {
            if (decoded.type !== 'p2pkh') {
              throw new Error('PoL timelock destination must be a P2PKH (KT.../kt...) address');
            }
            return {
              scriptPubKey: buildCltvTimelockScript(lockHeight, decoded.hash),
              satoshis: amountSats
            };
          })()
        : { address: destAddress, satoshis: amountSats };

      const feeRatePerKb =
        params.feeTier === 'economy'
          ? BigInt(snap.feeEconomySatPerKb)
          : params.feeTier === 'fast'
            ? BigInt(snap.feeFastSatPerKb)
            : BigInt(snap.feeStandardSatPerKb);

      const memoClean = params.opReturnMemo?.trim();
      const opReturnData = memoClean ? utf8ToBytes(memoClean) : undefined;
      const utxos = deserializeUtxos(snap.utxos);
      const signableUtxos = this.matchSignableUtxos(utxos, ctx.list);

      const signed = buildAndSignTransaction({
        network: profile.network,
        utxos: signableUtxos,
        destinations: [dest],
        changeAddress: ctx.primaryAddress,
        currentHeight: snap.tipHeight,
        opReturnData,
        feeRatePerKb,
        subtractFeeFromOutputIndex: params.subtractFee ? 0 : undefined
      });

      // Verify every signed input against raw funding transaction before releasing signed hex
      const { failover } = this.createTransportBundle(profile);
      try {
        const rawCache = new Map<string, string>();
        for (const inp of signed.tx.inputs) {
          const matchedUtxo = signableUtxos.find((u) => u.txid === inp.txid && u.vout === inp.vout);
          if (!matchedUtxo) continue;
          let rawHex = rawCache.get(inp.txid);
          if (rawHex === undefined) {
            rawHex = await failover.getRawTransaction(inp.txid).catch(() => '');
            rawCache.set(inp.txid, rawHex);
          }
          if (rawHex) {
            verifyUtxoAgainstRawTx(matchedUtxo, rawHex);
          }
        }
      } finally {
        await failover.close().catch(() => {});
      }

      return {
        hex: signed.hex,
        txid: signed.txid,
        destinationAddress: destAddress,
        amountSatoshis: (signed.outputSumSatoshis - signed.changeSatoshis).toString(),
        feeSatoshis: signed.feeSatoshis.toString(),
        changeSatoshis: signed.changeSatoshis.toString(),
        size: signed.size,
        opReturn1000xWarning: Boolean(opReturnData),
        polLockHeight: lockHeight
      };
    } finally {
      ctx.wipe();
      await this.touchAutoLock();
    }
  }

  async broadcastRawHex(rawHex: string): Promise<string> {
    const profile = await this.getProfile();
    if (!profile) throw new Error('No wallet configured');
    const { failover } = this.createTransportBundle(profile);
    try {
      const txid = await failover.broadcastTransaction(rawHex.trim());
      return txid;
    } finally {
      await failover.close().catch(() => {});
    }
  }

  async prepareAndBroadcastSend(params: {
    recipientInput: string;
    amountStr?: string;
    subtractFee?: boolean;
    feeTier?: 'economy' | 'standard' | 'fast';
    opReturnMemo?: string;
    lockHeight?: number;
  }): Promise<{ txid: string; feeSatoshis: string; size: number }> {
    const preview = await this.prepareSendPreview(params);
    const txid = await this.broadcastRawHex(preview.hex);
    await this.syncBalance().catch(() => {});
    return {
      txid,
      feeSatoshis: preview.feeSatoshis,
      size: preview.size
    };
  }

  async verifySpvProof(txid: string): Promise<SpvVerificationRecord> {
    const profile = await this.getProfile();
    if (!profile) throw new Error('No wallet configured');
    const { failover, electrums } = this.createTransportBundle(profile);
    try {
      const [proof, rawTxHex] = await Promise.all([
        failover.getMerkleProof(txid),
        failover.getRawTransaction(txid).catch(() => undefined)
      ]);
      const electrumSettled = await Promise.allSettled(
        electrums.map((el) =>
          el.call<{ merkleroot: string }>('krista.block.header_info', [proof.blockHeight])
        )
      );
      const electrumRoots: string[] = [];
      for (const res of electrumSettled) {
        if (res.status === 'fulfilled' && res.value?.merkleroot) {
          const clean = res.value.merkleroot.trim().toLowerCase();
          if (clean) electrumRoots.push(clean);
        }
      }

      const allRoots = new Set<string>(electrumRoots);
      if (proof.merkleRoot?.trim()) {
        allRoots.add(proof.merkleRoot.trim().toLowerCase());
      }

      if (allRoots.size > 1) {
        throw new Error('Conflicting Merkle roots reported by configured Electrum servers');
      }
      const merkleroot = [...allRoots][0] ?? '';
      if (!merkleroot) {
        throw new Error('Could not retrieve block Merkle root from Electrum server');
      }
      const verified = verifyMerkleProof(proof, merkleroot, { rawTxHex });
      const record: SpvVerificationRecord = {
        verified,
        blockHeight: proof.blockHeight,
        merkleroot,
        pos: proof.pos,
        crossChecked: electrumRoots.length >= 2
      };
      const existing = await this.getSpvMap();
      await this.storage.local.set({ [K_SPV]: { ...existing, [txid]: record } });
      return record;
    } catch (err) {
      return {
        verified: false,
        blockHeight: 0,
        merkleroot: '',
        pos: 0,
        crossChecked: false,
        error: err instanceof Error ? err.message : String(err)
      };
    } finally {
      await failover.close().catch(() => {});
    }
  }

  async signMessageLocal(message: string): Promise<{ address: string; signature: string }> {
    const { profile, ctx } = await this.requireUnlockedKeyContext();
    try {
      const first = ctx.list[0]!;
      const signature = signMessage(message, first.privateKey, true, profile.network);
      return { address: first.address, signature };
    } finally {
      ctx.wipe();
      await this.touchAutoLock();
    }
  }

  async verifyMessageLocal(message: string, signature: string, address: string): Promise<boolean> {
    const profile = await this.getProfile();
    return verifyMessage(message, signature.trim(), address.trim(), profile?.network ?? 'mainnet');
  }

  async buildUnsignedPsbt(params: {
    recipientInput: string;
    amountStr: string;
  }): Promise<{ psbtBase64: string; feeSatoshis: string }> {
    const profile = await this.getProfile();
    if (!profile) throw new Error('No wallet configured');
    const snap = await this.syncBalance();
    const net = getNetwork(profile.network);
    const decoded = decodeAddress(params.recipientInput.trim(), profile.network);
    const sendSats = kristaToSatoshis(params.amountStr.trim());
    if (sendSats <= 0n) throw new Error('Amount must be > 0');

    const spendable = partitionUtxos(deserializeUtxos(snap.utxos), snap.tipHeight, net).spendable;
    if (spendable.length === 0) throw new Error('No spendable UTXOs');

    const feeRate = BigInt(snap.feeStandardSatPerKb);
    const estFee = estimateMinRelayFee(250, false, net, feeRate);
    const selected = selectUtxosLargestFirst(spendable, sendSats + estFee);
    const inSum = selected.reduce((s, u) => s + u.satoshis, 0n);
    if (inSum < sendSats + estFee) throw new Error('Insufficient spendable balance');

    const changeAddr = profile.publicAddresses.p2pkh[0]!;
    const finalFee = estimateMinRelayFee(10 + selected.length * 148 + 68, false, net, feeRate);
    const changeSats = inSum - sendSats - finalFee;
    if (changeSats < 0n) throw new Error('Insufficient balance after fee');

    const outputs = [{ satoshis: sendSats, scriptPubKey: decoded.scriptPubKey }];
    if (changeSats >= net.dustThreshold) {
      outputs.push({ satoshis: changeSats, scriptPubKey: addressToScriptPubKey(changeAddr, net) });
    }

    const tx: Transaction = {
      version: 1,
      inputs: selected.map((u) => ({
        txid: u.txid,
        vout: u.vout,
        scriptSig: new Uint8Array(0),
        sequence: u.lockHeight ? 0xfffffffe : 0xffffffff
      })),
      outputs,
      locktime: selected.reduce((m, u) => Math.max(m, u.lockHeight ?? 0), 0)
    };

    const { failover } = this.createTransportBundle(profile);
    const rawTxMap = new Map<string, Uint8Array>();
    try {
      for (const u of selected) {
        if (classifyScriptPubKey(u.scriptPubKey).type !== 'witness_v1_taproot' && !rawTxMap.has(u.txid)) {
          const rawHex = await failover.getRawTransaction(u.txid).catch(() => '');
          if (rawHex) {
            verifyUtxoAgainstRawTx(u, rawHex);
            rawTxMap.set(u.txid, hexToBytes(rawHex));
          }
        }
      }
    } finally {
      await failover.close().catch(() => {});
    }

    const psbt = createPsbt(
      tx,
      selected.map((u) => {
        const rawPrev = rawTxMap.get(u.txid);
        if (classifyScriptPubKey(u.scriptPubKey).type !== 'witness_v1_taproot' && rawPrev) {
          return { nonWitnessUtxo: rawPrev };
        }
        return { witnessUtxo: { satoshis: u.satoshis, scriptPubKey: u.scriptPubKey } };
      })
    );

    return {
      psbtBase64: encodePsbtBase64(psbt),
      feeSatoshis: finalFee.toString()
    };
  }

  async inspectPsbt(b64: string): Promise<{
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
    hasOpReturn: boolean;
    outputs: Array<{
      amountKrista: string;
      scriptType: string;
      address: string | null;
      isOwnChange: boolean;
      lockHeight: number | null;
    }>;
  }> {
    const profile = await this.getProfile();
    const ownAddresses = profile
      ? [...profile.publicAddresses.p2pkh, ...profile.publicAddresses.taproot]
      : [];
    const summary = inspectPsbtSummary(b64.trim(), profile?.network ?? 'mainnet', ownAddresses);
    return {
      inputsCount: summary.inputsCount,
      signedCount: summary.signedInputsCount,
      finalizedCount: summary.finalizedInputsCount,
      totalInputSatoshis: summary.totalInputSatoshis !== null ? summary.totalInputSatoshis.toString() : null,
      totalOutputSatoshis: summary.totalOutputSatoshis.toString(),
      feeSatoshis: summary.feeSatoshis !== null ? summary.feeSatoshis.toString() : null,
      absurdFeeWarning: summary.absurdFeeWarning,
      locktime: summary.locktime,
      hasNonAllSighash: summary.hasNonAllSighash,
      unverifiedLegacyInputsCount: summary.unverifiedLegacyInputsCount,
      hasOpReturn: summary.hasOpReturn,
      outputs: summary.outputs.map((o) => ({
        amountKrista: o.amountKrista,
        scriptType: o.scriptType,
        address: o.address,
        isOwnChange: o.isOwnChange,
        lockHeight: o.lockHeight
      }))
    };
  }

  async signAndFinalizePsbt(
    b64: string,
    options: { requireNonWitnessUtxoForLegacy?: boolean; allowNonAllSighash?: boolean } = {}
  ): Promise<{
    psbtBase64: string;
    signedCount: number;
    finalized: boolean;
    rawHex?: string;
    txid?: string;
  }> {
    const { ctx } = await this.requireUnlockedKeyContext();
    try {
      const psbt = decodePsbt(b64.trim());
      const byPkh = new Map<string, DerivedKeyMaterial>();
      const byScript = new Map<string, DerivedKeyMaterial>();
      for (const k of ctx.list) {
        byScript.set(k.scriptHex, k);
        if (k.pubkeyHashHex) byPkh.set(k.pubkeyHashHex, k);
      }

      let signedCount = 0;
      for (let i = 0; i < psbt.inputs.length; i++) {
        const utxo = getPsbtInputUtxo(psbt, i);
        const cls = classifyScriptPubKey(utxo.scriptPubKey);
        let key: DerivedKeyMaterial | undefined;
        if (
          (cls.type === 'pubkeyhash' ||
            cls.type === 'cltv_timelock' ||
            cls.type === 'adam_coinlock' ||
            cls.type === 'adam_powlock') &&
          cls.hash
        ) {
          key = byPkh.get(bytesToHex(cls.hash));
        } else if (cls.type === 'witness_v1_taproot') {
          key = byScript.get(bytesToHex(utxo.scriptPubKey));
        }
        if (key) {
          signPsbtInput(psbt, i, key.privateKey, {
            isTweakedKey: key.isTaproot ? false : undefined,
            requireNonWitnessUtxoForLegacy: options.requireNonWitnessUtxoForLegacy ?? false,
            allowNonAllSighash: options.allowNonAllSighash ?? false
          });
          signedCount++;
        }
      }

      const finalized = finalizePsbt(psbt);
      let rawHex: string | undefined;
      let txid: string | undefined;
      if (finalized) {
        const tx = extractTransactionFromPsbt(psbt);
        const raw = serializeTransaction(tx);
        rawHex = bytesToHex(raw);
        txid = getTxid(raw);
      }

      return {
        psbtBase64: encodePsbtBase64(psbt),
        signedCount,
        finalized,
        rawHex,
        txid
      };
    } finally {
      ctx.wipe();
      await this.touchAutoLock();
    }
  }

  // ==================== dApp Provider RPC & Permission Gate ====================

  async revokeConnectedSite(origin: string): Promise<ExtUiState> {
    const list = await this.getConnectedSites();
    const filtered = list.filter((s) => s.origin !== origin);
    await this.storage.local.set({ [K_CONNECTED]: filtered });
    await this.hooks.onDappEvent?.({
      event: 'disconnect',
      data: { origin },
      targetOrigin: origin
    });
    await this.hooks.onDappEvent?.({
      event: 'accountsChanged',
      data: [],
      targetOrigin: origin
    });
    return this.getState();
  }

  private validateDappOrigin(origin: string): string {
    if (!origin || origin === 'null') {
      throw new DappRpcError(4100, `Origin not permitted: ${origin}`);
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new DappRpcError(4100, `Malformed origin: ${origin}`);
    }
    if (parsed.origin !== origin || !parsed.hostname) {
      throw new DappRpcError(4100, `Origin not permitted: ${origin}`);
    }
    if (parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      return parsed.origin;
    }
    throw new DappRpcError(4100, `Origin not permitted: ${origin}`);
  }

  async handleDappRequest(rawOrigin: string, method: string, params: unknown[] = []): Promise<unknown> {
    const origin = this.validateDappOrigin(rawOrigin);

    const profile = await this.getProfile();
    const connected = await this.getConnectedSites();
    const isConnected = connected.some(
      (c) => c.origin === origin && (!profile || c.network === profile.network)
    );

    switch (method) {
      case 'krista_getNetwork':
        return { network: profile?.network ?? 'mainnet' };

      case 'krista_accounts': {
        if (!profile || !isConnected) return [];
        const list = [profile.publicAddresses.p2pkh[0], profile.publicAddresses.taproot[0]].filter(
          (v): v is string => Boolean(v)
        );
        return list;
      }

      case 'krista_getBalance': {
        if (!isConnected) throw new DappRpcError(4100, 'Unauthorized: website not connected');
        if (!profile) throw new DappRpcError(4900, 'No wallet initialized');
        const snap = await this.syncBalance();
        return {
          spendable: snap.spendableSatoshis,
          locked: snap.lockedSatoshis,
          immature: snap.immatureSatoshis,
          pending: snap.unconfirmedSatoshis,
          tipHeight: snap.tipHeight,
          unit: 'satoshi'
        };
      }

      case 'krista_disconnect':
        await this.revokeConnectedSite(origin);
        return { disconnected: true };

      case 'krista_requestAccounts': {
        if (!profile) throw new DappRpcError(4900, 'Create or restore a wallet in KRISTA first');
        return this.enqueueApproval(origin, 'krista_requestAccounts', params, {
          network: profile.network,
          addresses: [profile.publicAddresses.p2pkh[0], profile.publicAddresses.taproot[0]].filter(Boolean)
        });
      }

      case 'krista_signMessage': {
        if (!isConnected) throw new DappRpcError(4100, 'Unauthorized: connect wallet first');
        if (!profile || profile.mode === 'watch_only') {
          throw new DappRpcError(4200, 'Cannot sign with watch-only wallet');
        }
        const message = typeof params[0] === 'string' ? params[0] : '';
        if (!message) throw new DappRpcError(-32602, 'Message string is required');
        if (message.length > MAX_SIGN_MESSAGE_CHARS) {
          throw new DappRpcError(-32602, `Message exceeds maximum length (${MAX_SIGN_MESSAGE_CHARS} chars)`);
        }
        return this.enqueueApproval(origin, 'krista_signMessage', [message], {
          messagePreview: message,
          messageLength: message.length,
          signerAddress: profile.publicAddresses.p2pkh[0]
        });
      }

      case 'krista_signPsbt': {
        if (!isConnected) throw new DappRpcError(4100, 'Unauthorized: connect wallet first');
        if (!profile || profile.mode === 'watch_only') {
          throw new DappRpcError(4200, 'Cannot sign PSBT with watch-only wallet');
        }
        const psbtB64 = typeof params[0] === 'string' ? params[0] : '';
        if (!psbtB64) throw new DappRpcError(-32602, 'PSBT base64 string is required');
        const summary = await this.inspectPsbt(psbtB64);
        if (summary.hasNonAllSighash) {
          throw new DappRpcError(-32602, 'dApp PSBTs using non-ALL sighash types are rejected for safety');
        }
        if (summary.unverifiedLegacyInputsCount > 0) {
          throw new DappRpcError(-32602, 'dApp PSBTs with legacy/CLTV inputs must supply full nonWitnessUtxo transactions');
        }
        return this.enqueueApproval(origin, 'krista_signPsbt', [psbtB64], {
          inputsCount: summary.inputsCount,
          totalInputSatoshis: summary.totalInputSatoshis,
          totalOutputSatoshis: summary.totalOutputSatoshis,
          feeSatoshis: summary.feeSatoshis,
          absurdFeeWarning: summary.absurdFeeWarning,
          locktime: summary.locktime,
          opReturn1000xWarning: summary.hasOpReturn,
          outputs: summary.outputs
        });
      }

      case 'krista_sendTransaction': {
        if (!isConnected) throw new DappRpcError(4100, 'Unauthorized: connect wallet first');
        if (!profile || profile.mode === 'watch_only') {
          throw new DappRpcError(4200, 'Cannot send transactions from watch-only wallet');
        }
        const rawReq = (params[0] ?? {}) as {
          to?: string;
          amount?: string;
          memo?: string;
          lockHeight?: number;
        };
        if (typeof rawReq.to !== 'string' || !rawReq.to.trim()) {
          throw new DappRpcError(-32602, 'Destination "to" address is required');
        }

        const rawTo = rawReq.to.trim();
        let destAddress: string;
        let amountText = typeof rawReq.amount === 'string' ? rawReq.amount.trim() : '';
        let decoded: ReturnType<typeof decodeAddress>;
        try {
          if (/^kristatech:/i.test(rawTo)) {
            const uri = parsePaymentUri(rawTo, profile.network);
            destAddress = uri.address;
            decoded = uri.decoded;
            if (!amountText && uri.amount) amountText = uri.amount;
          } else {
            decoded = decodeAddress(rawTo, profile.network);
            destAddress = decoded.address;
          }
        } catch (err) {
          throw new DappRpcError(-32602, err instanceof Error ? err.message : 'Invalid destination');
        }

        if (!amountText) {
          throw new DappRpcError(-32602, 'Transaction "amount" is required');
        }
        let amountSats: bigint;
        try {
          amountSats = kristaToSatoshis(amountText);
        } catch (err) {
          throw new DappRpcError(-32602, err instanceof Error ? err.message : 'Invalid amount');
        }
        const net = getNetwork(profile.network);
        if (amountSats <= 0n || amountSats < net.dustThreshold) {
          throw new DappRpcError(-32602, `Amount must exceed dust threshold (${net.dustThreshold} satoshis)`);
        }

        const memoClean = typeof rawReq.memo === 'string' ? rawReq.memo.trim() : '';
        if (memoClean && utf8ToBytes(memoClean).length > net.maxOpReturnBytes) {
          throw new DappRpcError(-32602, `OP_RETURN memo exceeds ${net.maxOpReturnBytes} bytes`);
        }

        let lockHeight: number | undefined;
        if (rawReq.lockHeight !== undefined && rawReq.lockHeight !== null) {
          if (
            !Number.isInteger(rawReq.lockHeight) ||
            rawReq.lockHeight <= 0 ||
            rawReq.lockHeight >= 500_000_000
          ) {
            throw new DappRpcError(-32602, 'Invalid PoL lockHeight');
          }
          if (decoded.type !== 'p2pkh') {
            throw new DappRpcError(-32602, 'PoL timelock destination must be a P2PKH address');
          }
          lockHeight = rawReq.lockHeight;
        }

        const snap = await this.getCachedSnapshot();
        const feeRate = snap ? BigInt(snap.feeStandardSatPerKb) : net.minRelayFeePerKb;
        const estFee = estimateMinRelayFee(250, Boolean(memoClean), net, feeRate);
        const normalizedAmount = satoshisToKrista(amountSats);
        const normalizedReq = {
          to: destAddress,
          amount: normalizedAmount,
          memo: memoClean || undefined,
          lockHeight
        };

        return this.enqueueApproval(origin, 'krista_sendTransaction', [normalizedReq], {
          to: destAddress,
          amount: normalizedAmount,
          amountSatoshis: amountSats.toString(),
          feeSatoshis: estFee.toString(),
          memo: memoClean || null,
          lockHeight: lockHeight ?? null,
          opReturn1000xWarning: Boolean(memoClean)
        });
      }

      default:
        throw new DappRpcError(4200, `Unsupported method: ${method}`);
    }
  }

  private async enqueueApproval(
    origin: string,
    method: ApprovalMethod,
    params: unknown[],
    previewSummary: Record<string, unknown>
  ): Promise<unknown> {
    const now = Date.now();
    const rawExisting = await this.getPendingApprovals();
    const existing: PendingApprovalRequest[] = [];
    let pruned = false;

    for (const item of rawExisting) {
      if (now - item.createdAt > APPROVAL_TTL_MS) {
        pruned = true;
        const w = this.waiters.get(item.id);
        this.waiters.delete(item.id);
        w?.reject(new DappRpcError(4001, 'Approval request expired'));
      } else {
        existing.push(item);
      }
    }

    if (pruned) {
      await this.storage.session.set({ [K_APPROVALS]: existing });
      await this.hooks.onApprovalChanged?.(existing.length);
    }

    if (method === 'krista_requestAccounts') {
      const dup = existing.find((r) => r.origin === origin && r.method === 'krista_requestAccounts');
      if (dup) {
        throw new DappRpcError(-32002, 'Connection approval already pending for this site');
      }
    }

    if (existing.length >= MAX_PENDING_TOTAL) {
      throw new DappRpcError(-32002, 'Too many pending approval requests');
    }
    const perOriginCount = existing.filter((r) => r.origin === origin).length;
    if (perOriginCount >= MAX_PENDING_PER_ORIGIN) {
      throw new DappRpcError(-32002, 'Too many pending requests from this website');
    }

    const req: PendingApprovalRequest = {
      id: randomIdHex(8),
      origin,
      method,
      params,
      previewSummary,
      createdAt: now
    };

    const list = [...existing, req];
    await this.storage.session.set({ [K_APPROVALS]: list });
    await this.hooks.onApprovalChanged?.(list.length);

    if (this.hooks.onOpenApprovalWindow) {
      const winId = await this.hooks.onOpenApprovalWindow(req);
      if (winId !== undefined) {
        const refreshed = await this.getPendingApprovals();
        const updated = refreshed.map((r) => (r.id === req.id ? { ...r, windowId: winId } : r));
        await this.storage.session.set({ [K_APPROVALS]: updated });
      }
    }

    return new Promise((resolve, reject) => {
      this.waiters.set(req.id, { resolve, reject });
    });
  }

  async resolveApproval(
    id: string,
    approved: boolean,
    unlockPassword?: string
  ): Promise<{ ok: true }> {
    const list = await this.getPendingApprovals();
    const target = list.find((r) => r.id === id);
    if (!target) {
      throw new Error('Approval request not found or already resolved');
    }

    const waiter = this.waiters.get(id);
    if (!approved) {
      await this.removeApproval(id);
      waiter?.reject(new DappRpcError(4001, 'User rejected request'));
      return { ok: true };
    }

    const profile = await this.getProfile();
    if (!profile) {
      await this.removeApproval(id);
      waiter?.reject(new DappRpcError(4900, 'No wallet found'));
      return { ok: true };
    }

    if (target.method !== 'krista_requestAccounts' && unlockPassword) {
      await this.unlock(unlockPassword);
    }

    let result: unknown;
    try {
      switch (target.method) {
        case 'krista_requestAccounts': {
          const connected = await this.getConnectedSites();
          if (!connected.some((c) => c.origin === target.origin && c.network === profile.network)) {
            const next = [
              ...connected.filter((c) => c.origin !== target.origin),
              {
                origin: target.origin,
                connectedAt: new Date().toISOString(),
                network: profile.network
              } satisfies ConnectedSiteRecord
            ];
            await this.storage.local.set({ [K_CONNECTED]: next });
          }
          const addrs = [profile.publicAddresses.p2pkh[0], profile.publicAddresses.taproot[0]].filter(
            (v): v is string => Boolean(v)
          );
          result = addrs;
          await this.hooks.onDappEvent?.({
            event: 'accountsChanged',
            data: addrs,
            targetOrigin: target.origin
          });
          break;
        }

        case 'krista_signMessage': {
          const msg = String(target.params[0] ?? '');
          result = await this.signMessageLocal(msg);
          break;
        }

        case 'krista_signPsbt': {
          const b64 = String(target.params[0] ?? '');
          result = await this.signAndFinalizePsbt(b64, {
            requireNonWitnessUtxoForLegacy: true,
            allowNonAllSighash: false
          });
          break;
        }

        case 'krista_sendTransaction': {
          const txReq = (target.params[0] ?? {}) as {
            to: string;
            amount?: string;
            memo?: string;
            lockHeight?: number;
          };
          result = await this.prepareAndBroadcastSend({
            recipientInput: txReq.to,
            amountStr: txReq.amount,
            opReturnMemo: txReq.memo,
            lockHeight: txReq.lockHeight
          });
          break;
        }
      }
    } catch (err) {
      // Unlock wrong password / backoff must keep modal open rather than closing request prematurely
      if (!unlockPassword || !(err instanceof Error && /decrypt|password|tag|attempts/i.test(err.message))) {
        await this.removeApproval(id);
        waiter?.reject(err instanceof Error ? err : new Error(String(err)));
      }
      throw err;
    }

    await this.removeApproval(id);
    waiter?.resolve(result);
    return { ok: true };
  }

  async cancelApprovalsForWindow(windowId: number): Promise<void> {
    const list = await this.getPendingApprovals();
    const toCancel = list.filter((r) => r.windowId === windowId);
    if (toCancel.length === 0) return;

    const remaining = list.filter((r) => r.windowId !== windowId);
    await this.storage.session.set({ [K_APPROVALS]: remaining });
    await this.hooks.onApprovalChanged?.(remaining.length);

    for (const req of toCancel) {
      const w = this.waiters.get(req.id);
      this.waiters.delete(req.id);
      w?.reject(new DappRpcError(4001, 'User rejected request'));
    }
  }

  private async removeApproval(id: string): Promise<void> {
    this.waiters.delete(id);
    const list = await this.getPendingApprovals();
    const remaining = list.filter((r) => r.id !== id);
    await this.storage.session.set({ [K_APPROVALS]: remaining });
    await this.hooks.onApprovalChanged?.(remaining.length);
  }
}
