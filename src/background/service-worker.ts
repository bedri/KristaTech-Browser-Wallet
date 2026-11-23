import { decodeAddress } from '@kristatech/sdk';
import { ExtensionController } from '../core/controller.ts';
import { createChromeStorageAdapter } from '../core/storage.ts';
import { DappRpcError, type PendingApprovalRequest } from '../core/types.ts';

const ALARM_AUTOLOCK = 'krista-autolock';
const K_TAB_ORIGINS = 'dapp_tab_origins';

let sessionIsolationPromise: Promise<void> | null = null;
let badgeRestoreTimer: ReturnType<typeof setTimeout> | null = null;

function requireSessionIsolation(): Promise<void> {
  if (!sessionIsolationPromise) {
    if (typeof chrome.storage.session.setAccessLevel !== 'function') {
      return Promise.reject(new Error('Session storage isolation API unavailable'));
    }
    sessionIsolationPromise = chrome.storage.session
      .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
      .catch((err) => {
        sessionIsolationPromise = null;
        throw err instanceof Error ? err : new Error('Failed to isolate session storage');
      });
  }
  return sessionIsolationPromise;
}

const storage = createChromeStorageAdapter(requireSessionIsolation);

async function recordDappTab(tabId: number | undefined, origin: string): Promise<void> {
  if (tabId === undefined) return;
  const res = await storage.session.get<{ [K_TAB_ORIGINS]?: Record<string, string> }>([
    K_TAB_ORIGINS
  ]);
  const map = { ...(res[K_TAB_ORIGINS] ?? {}), [String(tabId)]: origin };
  await storage.session.set({ [K_TAB_ORIGINS]: map });
}

async function broadcastDappEvent(
  event: 'accountsChanged' | 'networkChanged' | 'disconnect',
  data: unknown,
  targetOrigin?: string
): Promise<void> {
  const res = await storage.session.get<{ [K_TAB_ORIGINS]?: Record<string, string> }>([
    K_TAB_ORIGINS
  ]);
  const map = { ...(res[K_TAB_ORIGINS] ?? {}) };
  let mutated = false;

  for (const [tabIdStr, tabOrigin] of Object.entries(map)) {
    if (targetOrigin && tabOrigin !== targetOrigin) continue;
    const tabId = Number(tabIdStr);
    try {
      const tabInfo = await chrome.tabs.get(tabId);
      const currentTabOrigin = tabInfo?.url ? new URL(tabInfo.url).origin : '';
      if (!currentTabOrigin || currentTabOrigin !== tabOrigin) {
        delete map[tabIdStr];
        mutated = true;
        continue;
      }
      await chrome.tabs.sendMessage(tabId, {
        type: 'KRISTA_PROVIDER_EVENT',
        event,
        data
      });
    } catch {
      delete map[tabIdStr];
      mutated = true;
    }
  }

  if (mutated) {
    await storage.session.set({ [K_TAB_ORIGINS]: map });
  }
}

async function updatePendingBadge(pendingCount: number): Promise<void> {
  await chrome.action.setBadgeText({ text: pendingCount > 0 ? String(pendingCount) : '' });
  if (pendingCount > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: '#F5897C' });
  }
}

const controller = new ExtensionController(storage, {
  onScheduleAutoLock: async (minutes: number) => {
    await chrome.alarms.clear(ALARM_AUTOLOCK);
    await chrome.alarms.create(ALARM_AUTOLOCK, { delayInMinutes: Math.max(0.5, minutes) });
  },
  onClearAutoLock: async () => {
    await chrome.alarms.clear(ALARM_AUTOLOCK);
  },
  onOpenApprovalWindow: async (req: PendingApprovalRequest) => {
    const win = await chrome.windows.create({
      url: chrome.runtime.getURL(`approval/index.html?id=${encodeURIComponent(req.id)}`),
      type: 'popup',
      width: 430,
      height: 650,
      focused: true
    });
    return win?.id;
  },
  onApprovalChanged: async (pendingCount: number) => {
    await updatePendingBadge(pendingCount);
  },
  onDappEvent: async (evt) => {
    await broadcastDappEvent(evt.event, evt.data, evt.targetOrigin);
  }
});

void requireSessionIsolation().catch(() => {});

async function setupContextMenus(): Promise<void> {
  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: 'krista-open-sidepanel',
      title: 'Open KRISTA Side Panel',
      contexts: ['action', 'page']
    });
    chrome.contextMenus.create({
      id: 'krista-verify-selection',
      title: 'Verify KRISTA Address',
      contexts: ['selection']
    });
  } catch {
    // Ignore context menu setup errors on restricted hosts
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    await requireSessionIsolation().catch(() => {});
    await setupContextMenus();
  })();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_AUTOLOCK) {
    void controller.lock();
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void (async () => {
    if (info.menuItemId === 'krista-open-sidepanel' && tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    }

    if (info.menuItemId === 'krista-verify-selection' && info.selectionText) {
      const candidate = info.selectionText.trim();
      const st = await controller.getState();
      const net = st.profile?.network ?? 'mainnet';
      let valid = false;
      try {
        decodeAddress(candidate, net);
        valid = true;
      } catch {
        valid = false;
      }
      await chrome.action.setBadgeText({ text: valid ? 'OK' : 'ERR' });
      await chrome.action.setBadgeBackgroundColor({ color: valid ? '#16a34a' : '#dc2626' });
      if (badgeRestoreTimer) clearTimeout(badgeRestoreTimer);
      badgeRestoreTimer = setTimeout(() => {
        void controller
          .getState()
          .then((cur) => updatePendingBadge(cur.pendingApprovals.length))
          .catch(() => {});
      }, 3000);
    }
  })();
});

chrome.windows.onRemoved.addListener((windowId) => {
  void controller.cancelApprovalsForWindow(windowId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  const newUrl = changeInfo.url;
  if (!newUrl) return;
  void (async () => {
    const res = await storage.session.get<{ [K_TAB_ORIGINS]?: Record<string, string> }>([
      K_TAB_ORIGINS
    ]);
    const map = { ...(res[K_TAB_ORIGINS] ?? {}) };
    const prev = map[String(tabId)];
    if (!prev) return;
    let nextOrigin = '';
    try {
      nextOrigin = new URL(newUrl).origin;
    } catch {}
    if (nextOrigin !== prev) {
      delete map[String(tabId)];
      await storage.session.set({ [K_TAB_ORIGINS]: map });
    }
  })().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const res = await storage.session.get<{ [K_TAB_ORIGINS]?: Record<string, string> }>([
      K_TAB_ORIGINS
    ]);
    const map = { ...(res[K_TAB_ORIGINS] ?? {}) };
    if (String(tabId) in map) {
      delete map[String(tabId)];
      await storage.session.set({ [K_TAB_ORIGINS]: map });
    }
  })();
});

async function handleInternalAction(type: string, payload: any): Promise<unknown> {
  switch (type) {
    case 'EXT_GET_STATE':
      return controller.getState();
    case 'EXT_CREATE_HD':
      return controller.createHdWallet(payload);
    case 'EXT_RESTORE_MNEMONIC':
      return controller.restoreMnemonic(payload);
    case 'EXT_RESTORE_KEY':
      return controller.restoreKey(payload);
    case 'EXT_CREATE_WATCH_ONLY':
      return controller.createWatchOnly(payload);
    case 'EXT_UNLOCK':
      return controller.unlock(payload.password);
    case 'EXT_LOCK':
      return controller.lock();
    case 'EXT_TOUCH':
      await controller.touchAutoLock();
      return { ok: true };
    case 'EXT_WIPE':
      return controller.wipeWallet();
    case 'EXT_REVEAL_MNEMONIC':
      return { mnemonic: await controller.revealMnemonic(payload.password) };
    case 'EXT_EXPORT_BACKUP':
      return { backupJson: await controller.exportVaultBackup() };
    case 'EXT_ADD_ADDRESS':
      return controller.addNextAddress(payload.kind);
    case 'EXT_UPDATE_SETTINGS':
      return controller.updateSettings(payload);
    case 'EXT_SYNC_BALANCE':
      return controller.syncBalance();
    case 'EXT_PREPARE_SEND':
      return controller.prepareSendPreview(payload);
    case 'EXT_BROADCAST_TX':
      return { txid: await controller.broadcastRawHex(payload.rawHex) };
    case 'EXT_SEND_AND_BROADCAST':
      return controller.prepareAndBroadcastSend(payload);
    case 'EXT_VERIFY_SPV':
      return controller.verifySpvProof(payload.txid);
    case 'EXT_SIGN_MESSAGE':
      return controller.signMessageLocal(payload.message);
    case 'EXT_VERIFY_MESSAGE':
      return {
        valid: await controller.verifyMessageLocal(
          payload.message,
          payload.signature,
          payload.address
        )
      };
    case 'EXT_BUILD_PSBT':
      return controller.buildUnsignedPsbt(payload);
    case 'EXT_INSPECT_PSBT':
      return controller.inspectPsbt(payload.base64);
    case 'EXT_SIGN_PSBT':
      return controller.signAndFinalizePsbt(payload.base64);
    case 'EXT_REVOKE_SITE':
      return controller.revokeConnectedSite(payload.origin);
    case 'EXT_RESOLVE_APPROVAL':
      return controller.resolveApproval(payload.id, payload.approved, payload.password);
    default:
      throw new Error(`Unknown extension action: ${type}`);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  (async () => {
    try {
      if (message.type === 'DAPP_REQUEST') {
        const senderOrigin =
          sender.origin ?? (sender.url ? new URL(sender.url).origin : '');
        await recordDappTab(sender.tab?.id, senderOrigin);
        const result = await controller.handleDappRequest(
          senderOrigin,
          String(message.method ?? ''),
          Array.isArray(message.params) ? message.params : []
        );
        sendResponse({ ok: true, result });
        return;
      }

      if (message.type.startsWith('EXT_')) {
        const extPrefix = chrome.runtime.getURL('');
        const allowedPages = ['popup/index.html', 'sidepanel/index.html', 'approval/index.html'];
        const pageRel =
          typeof sender.url === 'string' && sender.url.startsWith(extPrefix)
            ? (sender.url.slice(extPrefix.length).split('?')[0] ?? '')
            : '';
        const isTrustedExtPage =
          sender.id === chrome.runtime.id &&
          !sender.tab &&
          allowedPages.includes(pageRel);
        if (!isTrustedExtPage) {
          sendResponse({ ok: false, code: 4100, error: 'Unauthorized message sender' });
          return;
        }
        const result = await handleInternalAction(message.type, message.payload ?? {});
        sendResponse({ ok: true, result });
        return;
      }

      sendResponse({ ok: false, error: 'Unsupported message type' });
    } catch (err) {
      const code = err instanceof DappRpcError ? err.code : -32603;
      const msg = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, code, error: msg });
    }
  })();

  return true;
});
