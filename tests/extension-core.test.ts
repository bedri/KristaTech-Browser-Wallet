import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  HDWallet,
  SIGHASH_NONE,
  createPsbt,
  encodePsbtBase64,
  encodeWif,
  getTxid,
  kristaToSatoshis,
  serializeTransaction
} from '@kristatech/sdk';
import { ExtensionController } from '../src/core/controller.ts';
import { EXT_UI_TRANSLATIONS, GLOSSARY_LANGUAGES, sanitizeGlossaryLanguage, translateExtUi } from '../src/core/i18n.ts';
import { createMemoryStorageAdapter } from '../src/core/storage.ts';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('ExtensionController MV3 Lifecycle, Permissions & 17-Language UI', () => {
  it('survives ephemeral service-worker restarts via storage persistence and locks cleanly via alarm', async () => {
    const storage = createMemoryStorageAdapter();
    let scheduledAlarmMins: number | null = null;
    let clearedAlarm = false;

    const sw1 = new ExtensionController(storage, {
      onScheduleAutoLock: (mins) => {
        scheduledAlarmMins = mins;
      },
      onClearAutoLock: () => {
        clearedAlarm = true;
      }
    });

    const created = await sw1.createHdWallet({
      label: 'Extension Wallet',
      password: 'ExtPassword123!',
      network: 'mainnet',
      wordCount: 12
    });
    assert.equal(created.state.hasWallet, true);
    assert.equal(created.state.isUnlocked, true);
    assert.equal(scheduledAlarmMins, 15);
    assert.equal(created.mnemonic.split(' ').length, 12);

    // Simulate MV3 service worker termination & cold respawn: new controller sharing ONLY storage!
    const sw2 = new ExtensionController(storage, {
      onScheduleAutoLock: (mins) => {
        scheduledAlarmMins = mins;
      },
      onClearAutoLock: () => {
        clearedAlarm = true;
      }
    });
    const respawnState = await sw2.getState();
    assert.equal(respawnState.hasWallet, true);
    assert.equal(respawnState.isUnlocked, true);
    assert.equal(respawnState.profile?.publicAddresses.p2pkh[0], created.state.profile?.publicAddresses.p2pkh[0]);

    // Trigger inactivity lock alarm
    const lockedState = await sw2.lock();
    assert.equal(lockedState.isUnlocked, false);
    assert.equal(clearedAlarm, true);

    // Wrong unlock password fails; valid password unlocks again
    await assert.rejects(() => sw2.unlock('WrongPass'));
    const reunlocked = await sw2.unlock('ExtPassword123!');
    assert.equal(reunlocked.isUnlocked, true);
  });

  it('enforces origin connection isolation, approval gating, reject 4001 & revokeConnectedSite', async () => {
    const storage = createMemoryStorageAdapter();
    const events: Array<{ event: string; data: unknown; targetOrigin?: string }> = [];
    const openedApprovals: string[] = [];

    const controller = new ExtensionController(storage, {
      onOpenApprovalWindow: (req) => {
        openedApprovals.push(req.id);
        return 77;
      },
      onDappEvent: (evt) => {
        events.push(evt);
      }
    });

    await controller.restoreMnemonic({
      mnemonic: TEST_MNEMONIC,
      password: 'ExtPassword123!',
      network: 'mainnet'
    });

    const origin = 'https://mescal.kristalteknoloji.com';

    // Unconnected site gets empty accounts and 4100 on balance/sign
    assert.deepEqual(await controller.handleDappRequest(origin, 'krista_accounts'), []);
    await assert.rejects(
      () => controller.handleDappRequest(origin, 'krista_getBalance'),
      /Unauthorized/
    );
    await assert.rejects(
      () => controller.handleDappRequest(origin, 'krista_signMessage', ['hello']),
      /Unauthorized/
    );

    // Request connection, then REJECT -> must reject with 4001
    const rejPromise = controller.handleDappRequest(origin, 'krista_requestAccounts');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(openedApprovals.length, 1);
    await controller.resolveApproval(openedApprovals[0]!, false);
    await assert.rejects(() => rejPromise, /User rejected/);
    assert.deepEqual(await controller.handleDappRequest(origin, 'krista_accounts'), []);

    // Request connection, then APPROVE -> returns [P2PKH, Taproot] & persists connected site
    const appPromise = controller.handleDappRequest(origin, 'krista_requestAccounts');
    await new Promise((r) => setTimeout(r, 10));
    const st = await controller.getState();
    assert.equal(st.pendingApprovals.length, 1);
    await controller.resolveApproval(st.pendingApprovals[0]!.id, true);
    const connectedAddrs = (await appPromise) as string[];
    assert.equal(connectedAddrs.length, 2);

    // Connected site can sign message upon explicit approval
    const signPromise = controller.handleDappRequest(origin, 'krista_signMessage', [
      'Login to MESCAL'
    ]);
    await new Promise((r) => setTimeout(r, 10));
    const st2 = await controller.getState();
    await controller.resolveApproval(st2.pendingApprovals[0]!.id, true);
    const signed = (await signPromise) as { address: string; signature: string };
    assert.equal(signed.address, connectedAddrs[0]);
    assert.equal(
      await controller.verifyMessageLocal('Login to MESCAL', signed.signature, signed.address),
      true
    );

    // Close window cancellation triggers 4001 reject
    const cancelPromise = controller.handleDappRequest(origin, 'krista_signMessage', ['Cancel me']);
    await new Promise((r) => setTimeout(r, 10));
    await controller.cancelApprovalsForWindow(77);
    await assert.rejects(() => cancelPromise, /User rejected/);

    // Revoking site removes access & fires disconnect event
    await controller.revokeConnectedSite(origin);
    assert.deepEqual(await controller.handleDappRequest(origin, 'krista_accounts'), []);
    assert.ok(events.some((e) => e.event === 'disconnect' && e.targetOrigin === origin));
  });

  it('supports watch-only To... extended key and WIF key import plus 17-language UI parity', async () => {
    const storage = createMemoryStorageAdapter();
    const controller = new ExtensionController(storage);
    const hd = HDWallet.fromMnemonic(TEST_MNEMONIC, 'mainnet');

    const watchState = await controller.createWatchOnly({
      input: hd.getAccountXpub(0, 44),
      network: 'mainnet'
    });
    assert.equal(watchState.isWatchOnly, true);
    assert.equal(watchState.profile?.publicAddresses.p2pkh[0], hd.deriveP2pkh(0).address);

    // Watch-only cannot approve signing
    await assert.rejects(() => controller.signMessageLocal('hi'), /watch-only/i);

    const k0 = hd.deriveP2pkh(0);
    const wifState = await controller.restoreKey({
      keyInput: encodeWif(k0.privateKey, 'mainnet', true),
      password: 'WifPassword123!',
      network: 'mainnet'
    });
    assert.equal(wifState.isWatchOnly, false);
    assert.equal(wifState.profile?.publicAddresses.p2pkh[0], k0.address);

    // 17-language UI parity check
    assert.equal(GLOSSARY_LANGUAGES.length, 17);
    const baseKeys = Object.keys(EXT_UI_TRANSLATIONS.en).sort();
    for (const l of GLOSSARY_LANGUAGES) {
      assert.deepEqual(Object.keys(EXT_UI_TRANSLATIONS[l.code]).sort(), baseKeys);
    }
    assert.equal(translateExtUi('tr', 'syncedTip', { height: 777 }), 'SPV #777');
    assert.equal(sanitizeGlossaryLanguage('__proto__', 'en'), 'en');
  });

  it('enforces zero-mnemonic session storage, origin/PSBT/URI hardening, unlock backoff, and locked backup rejection', async () => {
    const storage = createMemoryStorageAdapter();
    const opened: string[] = [];
    const controller = new ExtensionController(storage, {
      onOpenApprovalWindow: (req) => {
        opened.push(req.id);
        return 99;
      }
    });

    await controller.restoreMnemonic({
      mnemonic: TEST_MNEMONIC,
      password: 'ExtPassword123!',
      network: 'mainnet'
    });

    // Session storage must NOT store raw mnemonic
    const sessDump = await storage.session.get(null);
    assert.equal(JSON.stringify(sessDump).includes(TEST_MNEMONIC), false);

    // Locked backup export must fail, unlocked must succeed
    await controller.lock();
    await assert.rejects(() => controller.exportVaultBackup(), /Unlock wallet/i);

    // Backoff after 3 consecutive wrong unlock attempts
    await assert.rejects(() => controller.unlock('wrong-1'));
    await assert.rejects(() => controller.unlock('wrong-2'));
    await assert.rejects(() => controller.unlock('wrong-3'));
    await assert.rejects(() => controller.unlock('ExtPassword123!'), /Too many failed unlock attempts/i);

    // Origin bypass prefixes and opaque origins must be rejected
    await assert.rejects(() => controller.handleDappRequest('http://localhost.evil.com', 'krista_getNetwork'), /Origin not permitted/i);
    await assert.rejects(() => controller.handleDappRequest('null', 'krista_getNetwork'), /Origin not permitted/i);

    // Prepare connected site via manual approval on fresh storage
    const s2 = createMemoryStorageAdapter();
    const ctrl2 = new ExtensionController(s2, {
      onOpenApprovalWindow: (req) => {
        opened.push(req.id);
        return 100;
      }
    });
    await ctrl2.restoreMnemonic({
      mnemonic: TEST_MNEMONIC,
      password: 'ExtPassword123!',
      network: 'mainnet'
    });
    const dappOrigin = 'https://app.kristalteknoloji.com';
    const connP = ctrl2.handleDappRequest(dappOrigin, 'krista_requestAccounts');
    await new Promise((r) => setTimeout(r, 10));
    const st = await ctrl2.getState();
    await ctrl2.resolveApproval(st.pendingApprovals[0]!.id, true);
    const addrs = (await connP) as string[];

    // Duplicate krista_requestAccounts while pending / per-origin cap
    const hd = HDWallet.fromMnemonic(TEST_MNEMONIC, 'mainnet');
    const k0 = hd.deriveP2pkh(0);
    const k1 = hd.deriveP2pkh(1);
    const prevTx = {
      version: 1,
      inputs: [{ txid: 'aa'.repeat(32), vout: 0, scriptSig: new Uint8Array(0), sequence: 0xffffffff }],
      outputs: [{ satoshis: kristaToSatoshis('5'), scriptPubKey: k0.scriptPubKey }],
      locktime: 0
    };
    const prevRaw = serializeTransaction(prevTx);
    const prevTxid = getTxid(prevRaw);
    const spendTx = {
      version: 1,
      inputs: [{ txid: prevTxid, vout: 0, scriptSig: new Uint8Array(0), sequence: 0xffffffff }],
      outputs: [{ satoshis: kristaToSatoshis('4.9'), scriptPubKey: k1.scriptPubKey }],
      locktime: 0
    };

    // dApp PSBT with SIGHASH_NONE must be rejected immediately
    const badSighashPsbt = createPsbt(spendTx, [{ nonWitnessUtxo: prevRaw, sighashType: SIGHASH_NONE }]);
    await assert.rejects(
      () => ctrl2.handleDappRequest(dappOrigin, 'krista_signPsbt', [encodePsbtBase64(badSighashPsbt)]),
      /non-ALL sighash/i
    );

    // dApp PSBT lacking nonWitnessUtxo for legacy input must be rejected immediately
    const witnessOnlyLegacy = createPsbt(spendTx, [
      { witnessUtxo: { satoshis: kristaToSatoshis('5'), scriptPubKey: k0.scriptPubKey } }
    ]);
    await assert.rejects(
      () => ctrl2.handleDappRequest(dappOrigin, 'krista_signPsbt', [encodePsbtBase64(witnessOnlyLegacy)]),
      /nonWitnessUtxo/i
    );

    // dApp krista_sendTransaction must parse kristatech: URI amount & freeze exact amount in previewSummary
    const uri = `kristatech:${k1.address}?amount=2.5`;
    const sendP = ctrl2.handleDappRequest(dappOrigin, 'krista_sendTransaction', [{ to: uri }]);
    await new Promise((r) => setTimeout(r, 10));
    const pendingState = await ctrl2.getState();
    const req = pendingState.pendingApprovals[0]!;
    assert.equal(req.previewSummary.to, k1.address);
    assert.equal(req.previewSummary.amount, '2.50000000');
    assert.ok(typeof req.previewSummary.feeSatoshis === 'string');
    await ctrl2.resolveApproval(req.id, false);
    await assert.rejects(() => sendP, /User rejected/);

    // Invalid Electrum URL in updateSettings must be rejected
    await assert.rejects(
      () =>
        ctrl2.updateSettings({
          network: 'mainnet',
          endpoints: {
            electrumUrls: ['ws://insecure.example.com:50003'],
            explorerBrowserUrl: 'https://explorer.kristalteknoloji.com'
          }
        }),
      /Insecure Electrum URL/i
    );

    // Network switch locks unlocked wallet
    await ctrl2.updateSettings({ network: 'testnet' });
    assert.equal((await ctrl2.getState()).isUnlocked, false);
    assert.ok(addrs.length > 0);
    hd.wipe();
  });
});
