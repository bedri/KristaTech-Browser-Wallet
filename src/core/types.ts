import type {
  AddressHistoryItem,
  EncryptedVault,
  GlossaryLanguage,
  NetworkId,
  ScriptType
} from '@kristatech/sdk';

export interface ExtNetworkEndpoints {
  readonly electrumUrls: string[];
  readonly explorerUrl?: string;
  readonly explorerBrowserUrl: string;
}

export type ExtWalletMode = 'hd' | 'wif' | 'watch_only';
export type ThemePref = 'system' | 'light' | 'dark';

export type VaultSecretPayload =
  | {
      readonly kind: 'hd';
      readonly mnemonic: string;
      readonly passphrase: string;
    }
  | {
      readonly kind: 'wif';
      readonly privateKeyHex: string;
      readonly compressed: boolean;
    };

export type ExtWatchOnlyConfig =
  | {
      readonly kind: 'xpub';
      readonly xpub: string;
    }
  | {
      readonly kind: 'addresses';
      readonly addresses: string[];
    };

export interface StoredExtWalletProfile {
  readonly version: 1;
  readonly id: string;
  readonly label: string;
  readonly network: NetworkId;
  readonly mode: ExtWalletMode;
  readonly vault?: EncryptedVault;
  readonly watchOnly?: ExtWatchOnlyConfig;
  readonly receiveCount: number;
  readonly taprootCount: number;
  readonly publicAddresses: {
    readonly p2pkh: string[];
    readonly taproot: string[];
  };
  readonly endpoints: ExtNetworkEndpoints;
  readonly createdAt: string;
}

export type SessionKeyMaterial =
  | {
      readonly kind: 'hd_session';
      readonly p2pkhAccountXprv: string;
      readonly taprootAccountXprv: string;
    }
  | {
      readonly kind: 'wif';
      readonly privateKeyHex: string;
      readonly compressed: boolean;
    };

export interface SessionUnlockedRecord {
  readonly profileId: string;
  readonly network: NetworkId;
  readonly payload: SessionKeyMaterial;
  readonly unlockedAt: number;
}

export interface ConnectedSiteRecord {
  readonly origin: string;
  readonly connectedAt: string;
  readonly network: NetworkId;
}

export interface SerializedUtxo {
  readonly txid: string;
  readonly vout: number;
  readonly satoshis: string;
  readonly scriptHex: string;
  readonly scriptType: ScriptType;
  readonly address?: string;
  readonly blockHeight?: number | null;
  readonly confirmations: number;
  readonly lockHeight?: number | null;
  readonly isCoinbase?: boolean;
  readonly isCoinstake?: boolean;
}

export interface CachedBalanceSnapshot {
  readonly tipHeight: number;
  readonly tipHash: string;
  readonly spendableSatoshis: string;
  readonly lockedSatoshis: string;
  readonly immatureSatoshis: string;
  readonly confirmedSatoshis: string;
  readonly unconfirmedSatoshis: string;
  readonly feeStandardSatPerKb: string;
  readonly feeEconomySatPerKb: string;
  readonly feeFastSatPerKb: string;
  readonly utxos: SerializedUtxo[];
  readonly history: Array<Omit<AddressHistoryItem, 'feeSatoshis' | 'netSatoshis'>>;
  readonly syncedAt: string;
}

export interface SpvVerificationRecord {
  readonly verified: boolean;
  readonly blockHeight: number;
  readonly merkleroot: string;
  readonly pos: number;
  readonly crossChecked?: boolean;
  readonly error?: string;
}

export type ApprovalMethod =
  | 'krista_requestAccounts'
  | 'krista_signMessage'
  | 'krista_signPsbt'
  | 'krista_sendTransaction';

export interface PendingApprovalRequest {
  readonly id: string;
  readonly origin: string;
  readonly method: ApprovalMethod;
  readonly params: unknown[];
  readonly previewSummary: Record<string, unknown>;
  readonly createdAt: number;
  windowId?: number;
}

export interface ExtUiState {
  readonly hasWallet: boolean;
  readonly isUnlocked: boolean;
  readonly isWatchOnly: boolean;
  readonly profile: Omit<StoredExtWalletProfile, 'vault'> | null;
  readonly snapshot: CachedBalanceSnapshot | null;
  readonly spvResults: Record<string, SpvVerificationRecord>;
  readonly connectedSites: ConnectedSiteRecord[];
  readonly pendingApprovals: PendingApprovalRequest[];
  readonly locale: GlossaryLanguage;
  readonly theme: ThemePref;
  readonly autoLockMinutes: number;
}

export class DappRpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = 'DappRpcError';
    this.code = code;
  }
}
