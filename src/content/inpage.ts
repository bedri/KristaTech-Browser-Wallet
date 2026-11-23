/**
 * MAIN world provider injected onto allowlisted KristaTech hosts as window.krista.
 */

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

(() => {
  const origin = window.location.origin;
  if (!origin || origin === 'null') return;

  const win = window as Window & { krista?: unknown };
  if (win.krista) return;

  function randomRequestId(): string {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i]!.toString(16).padStart(2, '0');
    }
    return hex;
  }

  let rpcPort: MessagePort | null = null;
  const pending = new Map<string, PendingRequest>();
  const queuedOutgoing: Array<{ id: string; method: string; params: unknown[] }> = [];
  const listeners = new Map<string, Set<(data: unknown) => void>>();

  const onPortMessage = (event: MessageEvent) => {
    const msg = event.data as {
      kind?: string;
      id?: string;
      result?: unknown;
      error?: { code?: number; message?: string };
      event?: string;
      data?: unknown;
    } | null;

    if (!msg) return;

    if (msg.kind === 'response' && typeof msg.id === 'string') {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) {
        const err = new Error(msg.error.message || 'KRISTA provider error') as Error & {
          code?: number;
        };
        err.code = msg.error.code;
        entry.reject(err);
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (msg.kind === 'event' && typeof msg.event === 'string') {
      const set = listeners.get(msg.event);
      if (set) {
        for (const cb of set) {
          try {
            cb(msg.data);
          } catch {}
        }
      }
    }
  };

  const onInitPort = (event: MessageEvent) => {
    if (rpcPort) return;
    if (event.source !== window || event.origin !== origin) return;
    const msg = event.data as { target?: string } | null;
    if (!msg || msg.target !== 'krista-port-init') return;
    const port = event.ports?.[0];
    if (!port) return;

    rpcPort = port;
    window.removeEventListener('message', onInitPort);
    rpcPort.onmessage = onPortMessage;
    rpcPort.start();

    while (queuedOutgoing.length > 0) {
      const item = queuedOutgoing.shift()!;
      rpcPort.postMessage(item);
    }
  };

  window.addEventListener('message', onInitPort);
  window.postMessage({ target: 'krista-port-ready' }, origin);
  window.setTimeout(() => {
    if (!rpcPort) {
      window.postMessage({ target: 'krista-port-ready' }, origin);
    }
  }, 50);

  const request = <T = unknown>(args: { method: string; params?: unknown[] }): Promise<T> => {
    if (!args || typeof args.method !== 'string') {
      return Promise.reject(new Error('Invalid request arguments'));
    }
    const id = randomRequestId();
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject
      });
      const payload = {
        id,
        method: args.method,
        params: Array.isArray(args.params) ? args.params : []
      };
      if (rpcPort) {
        rpcPort.postMessage(payload);
      } else {
        queuedOutgoing.push(payload);
      }
    });
  };

  const provider = Object.freeze({
    isKrista: true,
    version: '0.1.0',
    request,
    connect: () => request<string[]>({ method: 'krista_requestAccounts' }),
    disconnect: () => request<{ disconnected: boolean }>({ method: 'krista_disconnect' }),
    getAccounts: () => request<string[]>({ method: 'krista_accounts' }),
    getNetwork: () => request<{ network: string }>({ method: 'krista_getNetwork' }),
    getBalance: () =>
      request<{
        spendable: string;
        locked: string;
        immature: string;
        pending: string;
        tipHeight: number;
        unit: string;
      }>({ method: 'krista_getBalance' }),
    signMessage: (message: string) =>
      request<{ address: string; signature: string }>({
        method: 'krista_signMessage',
        params: [message]
      }),
    signPsbt: (psbtBase64: string) =>
      request<{ psbtBase64: string; signedCount: number; finalized: boolean; rawHex?: string; txid?: string }>({
        method: 'krista_signPsbt',
        params: [psbtBase64]
      }),
    sendKrista: (tx: { to: string; amount?: string; memo?: string; lockHeight?: number }) =>
      request<{ txid: string; feeSatoshis: string; size: number }>({
        method: 'krista_sendTransaction',
        params: [tx]
      }),
    on: (event: string, cb: (data: unknown) => void) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
    },
    off: (event: string, cb: (data: unknown) => void) => {
      listeners.get(event)?.delete(cb);
    }
  });

  Object.defineProperty(window, 'krista', {
    value: provider,
    writable: false,
    enumerable: true,
    configurable: false
  });

  window.dispatchEvent(new Event('krista#initialized'));
})();
