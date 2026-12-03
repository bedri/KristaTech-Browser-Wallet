import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HDWallet, kristaToSatoshis } from '@kristatech/sdk';
import { ElectrumServer, loadConfigFromEnv } from '@kristatech/electrum-server';
import { ExtensionController } from '../src/core/controller.ts';
import { createMemoryStorageAdapter } from '../src/core/storage.ts';

const KRISTATECHD_BIN =
  process.env.KRISTATECHD_BIN ?? '/home/bedri/Coin-Projects/KristaTech-KRISTA/src/kristatechd';
const RPC_USER = 'exte2e';
const RPC_PASS = 'exte2epass';

function allocatePort(host = '127.0.0.1'): Promise<{ port: number; server: net.Server }> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      resolve({ port: addr.port, server: srv });
    });
  });
}

async function allocateTwoFreePorts(): Promise<[number, number]> {
  const a = await allocatePort();
  const b = await allocatePort();
  await Promise.all([
    new Promise<void>((res) => a.server.close(() => res())),
    new Promise<void>((res) => b.server.close(() => res()))
  ]);
  return [a.port, b.port];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rpcCall<T = unknown>(
  rpcPort: number,
  method: string,
  params: unknown[] = []
): Promise<T> {
  const auth = Buffer.from(`${RPC_USER}:${RPC_PASS}`, 'utf8').toString('base64');
  const res = await fetch(`http://127.0.0.1:${rpcPort}/`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ jsonrpc: '1.0', id: method, method, params })
  });
  const body = (await res.json()) as {
    result?: T;
    error?: { code: number; message: string } | null;
  };
  if (body.error) {
    throw new Error(`RPC ${method} (${body.error.code}): ${body.error.message}`);
  }
  return body.result as T;
}

describe('KRISTA Browser Wallet MV3 End-to-End Regtest (ExtensionController <-> ElectrumServer <-> kristatechd)', () => {
  let tmpDir = '';
  let rpcPort = 0;
  let daemon: ChildProcess | null = null;
  let electrum: ElectrumServer | null = null;
  let wsPort = 0;

  const rpc = <T = unknown>(method: string, params: unknown[] = []): Promise<T> =>
    rpcCall<T>(rpcPort, method, params);

  const cleanupSync = () => {
    if (daemon && daemon.exitCode === null) {
      try {
        daemon.kill('SIGKILL');
      } catch {}
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };

  before(async () => {
    assert.ok(fs.existsSync(KRISTATECHD_BIN), `Missing daemon at ${KRISTATECHD_BIN}`);
    const [p2pPort, allocRpc] = await allocateTwoFreePorts();
    rpcPort = allocRpc;
    tmpDir = fs.mkdtempSync(path.join('/tmp', 'krista-ext-e2e-'));
    const nodeDir = path.join(tmpDir, 'node');
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.writeFileSync(path.join(nodeDir, 'kristatech.conf'), '', 'utf8');

    process.on('exit', cleanupSync);

    daemon = spawn(
      KRISTATECHD_BIN,
      [
        '-regtest',
        `-datadir=${nodeDir}`,
        '-server=1',
        '-listen=0',
        '-txindex=1',
        `-port=${p2pPort}`,
        `-rpcport=${rpcPort}`,
        '-rpcbind=127.0.0.1',
        '-rpcallowip=127.0.0.1',
        `-rpcuser=${RPC_USER}`,
        `-rpcpassword=${RPC_PASS}`,
        '-fallbackfee=0.0001',
        '-printtoconsole=0'
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );

    const deadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const info = await rpc<{ chain: string }>('getblockchaininfo');
        if (info.chain === 'regtest') {
          ready = true;
          break;
        }
      } catch {}
      await sleep(200);
    }
    assert.ok(ready, 'Timed out waiting for regtest kristatechd');

    await rpc('generate', [110]);

    const config = loadConfigFromEnv({
      KRISTA_NETWORK: 'regtest',
      KRISTA_RPC_URL: `http://127.0.0.1:${rpcPort}/`,
      KRISTA_RPC_USER: RPC_USER,
      KRISTA_RPC_PASS: RPC_PASS,
      ELECTRUM_DB_PATH: path.join(tmpDir, 'electrum.sqlite'),
      ELECTRUM_TCP_PORT: '0',
      ELECTRUM_WS_PORT: '0',
      ELECTRUM_POLL_MS: '500'
    });
    electrum = new ElectrumServer(config);
    const addrs = await electrum.start({ initialSync: true, startPoll: false });
    wsPort = addrs.wsPort!;
  });

  after(async () => {
    process.removeListener('exit', cleanupSync);
    if (electrum) {
      await electrum.close();
      electrum = null;
    }
    if (daemon && daemon.exitCode === null) {
      try {
        await rpc('stop');
      } catch {}
      const deadline = Date.now() + 10_000;
      while (daemon.exitCode === null && Date.now() < deadline) {
        await sleep(100);
      }
      if (daemon.exitCode === null) daemon.kill('SIGKILL');
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes full dApp provider lifecycle: connect -> fund + PoL lock -> signMessage -> sendTransaction + SPV -> signPsbt + broadcast -> alarm lock', async () => {
    const storage = createMemoryStorageAdapter();
    const pendingQueue: string[] = [];

    const controller = new ExtensionController(storage, {
      onOpenApprovalWindow: (req) => {
        pendingQueue.push(req.id);
        return 101;
      }
    });

    const created = await controller.createHdWallet({
      label: 'Browser Regtest',
      password: 'ExtRegtestPass!1',
      network: 'regtest',
      wordCount: 12,
      endpoints: {
        electrumUrls: [`ws://127.0.0.1:${wsPort}`],
        explorerBrowserUrl: ''
      }
    });

    const p2pkhAddr = created.state.profile!.publicAddresses.p2pkh[0]!;
    const origin = 'https://mescal.kristalteknoloji.com';

    // 1) Approve dApp connection
    const connPromise = controller.handleDappRequest(origin, 'krista_requestAccounts');
    await sleep(10);
    assert.equal(pendingQueue.length, 1);
    await controller.resolveApproval(pendingQueue.pop()!, true);
    const accounts = (await connPromise) as string[];
    assert.equal(accounts[0], p2pkhAddr);
    assert.deepEqual(await controller.handleDappRequest(origin, 'krista_accounts'), accounts);

    const initBal = (await controller.handleDappRequest(origin, 'krista_getBalance')) as {
      spendable: string;
    };
    assert.equal(initBal.spendable, '0');

    // 2) Fund wallet + create PoL CLTV locked output -> verify dApp balance separates spendable vs locked
    await rpc('sendtoaddress', [p2pkhAddr, 50]);
    await rpc('generate', [1]);
    await electrum!.syncOnce();

    const snap1 = await controller.syncBalance();
    const lockHeight = snap1.tipHeight + 5;
    await controller.prepareAndBroadcastSend({
      recipientInput: p2pkhAddr,
      amountStr: '15',
      lockHeight
    });
    await rpc('generate', [1]);
    await electrum!.syncOnce();

    const balAfterLock = (await controller.handleDappRequest(origin, 'krista_getBalance')) as {
      spendable: string;
      locked: string;
    };
    assert.equal(balAfterLock.locked, kristaToSatoshis('15').toString());
    assert.ok(BigInt(balAfterLock.spendable) > kristaToSatoshis('34'));

    // 3) dApp krista_signMessage -> cross-verify with kristatechd verifymessage RPC
    const msgText = 'MESCAL Taproot Session #1';
    const signPromise = controller.handleDappRequest(origin, 'krista_signMessage', [msgText]);
    await sleep(10);
    await controller.resolveApproval(pendingQueue.pop()!, true);
    const sigRes = (await signPromise) as { address: string; signature: string };
    assert.equal(await rpc<boolean>('verifymessage', [sigRes.address, sigRes.signature, msgText]), true);

    // 4) dApp krista_sendTransaction (auto-protects locked UTXO) + SPV Merkle proof
    const externalWallet = HDWallet.fromMnemonic(created.mnemonic, 'regtest');
    const receiver = externalWallet.deriveP2pkh(3).address;
    externalWallet.wipe();

    const sendPromise = controller.handleDappRequest(origin, 'krista_sendTransaction', [
      { to: receiver, amount: '10' }
    ]);
    await sleep(10);
    await controller.resolveApproval(pendingQueue.pop()!, true);
    const sent = (await sendPromise) as { txid: string; feeSatoshis: string };
    assert.equal(sent.txid.length, 64);

    await rpc('generate', [1]);
    await electrum!.syncOnce();

    const spv = await controller.verifySpvProof(sent.txid);
    assert.equal(spv.verified, true);
    assert.ok(spv.blockHeight >= 113);

    // 5) dApp krista_signPsbt -> broadcast finalized TX -> confirm
    const unsigned = await controller.buildUnsignedPsbt({
      recipientInput: receiver,
      amountStr: '5'
    });
    const psbtPromise = controller.handleDappRequest(origin, 'krista_signPsbt', [
      unsigned.psbtBase64
    ]);
    await sleep(10);
    await controller.resolveApproval(pendingQueue.pop()!, true);
    const signedPsbt = (await psbtPromise) as { finalized: boolean; rawHex: string; txid: string };
    assert.equal(signedPsbt.finalized, true);

    const broadcasted = await controller.broadcastRawHex(signedPsbt.rawHex);
    assert.equal(broadcasted, signedPsbt.txid);
    await rpc('generate', [1]);
    await electrum!.syncOnce();
    assert.equal((await controller.verifySpvProof(broadcasted)).verified, true);

    // 6) Simulate auto-lock alarm -> session cleared
    const locked = await controller.lock();
    assert.equal(locked.isUnlocked, false);
  });
});
