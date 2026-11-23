/**
 * ISOLATED world content script bridging a single-use MessagePort <-> chrome.runtime.sendMessage.
 */

(() => {
  const origin = window.location.origin;
  if (!origin || origin === 'null') return;

  let portTransferred = false;
  let rpcPort: MessagePort | null = null;

  const handlePortMessage = (event: MessageEvent) => {
    const data = event.data as {
      id?: string;
      method?: string;
      params?: unknown[];
    } | null;

    if (!data || typeof data.id !== 'string' || typeof data.method !== 'string') {
      return;
    }

    void (async () => {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'DAPP_REQUEST',
          method: data.method,
          params: Array.isArray(data.params) ? data.params : []
        })) as { ok?: boolean; result?: unknown; code?: number; error?: string };

        rpcPort?.postMessage({
          kind: 'response',
          id: data.id,
          result: res?.ok ? res.result : undefined,
          error: res?.ok
            ? undefined
            : { code: res?.code ?? -32603, message: res?.error ?? 'Extension error' }
        });
      } catch (err) {
        rpcPort?.postMessage({
          kind: 'response',
          id: data.id,
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Disconnected from KRISTA extension'
          }
        });
      }
    })();
  };

  const onHandshakeReady = (event: MessageEvent) => {
    if (portTransferred) return;
    if (event.source !== window || event.origin !== origin) return;
    const data = event.data as { target?: string } | null;
    if (!data || data.target !== 'krista-port-ready') return;

    portTransferred = true;
    window.removeEventListener('message', onHandshakeReady);

    const channel = new MessageChannel();
    rpcPort = channel.port1;
    rpcPort.onmessage = handlePortMessage;
    rpcPort.start();

    window.postMessage({ target: 'krista-port-init' }, origin, [channel.port2]);
  };

  window.addEventListener('message', onHandshakeReady);

  chrome.runtime.onMessage.addListener(
    (
      message: { type?: string; event?: string; data?: unknown },
      sender: chrome.runtime.MessageSender
    ) => {
      if (sender.id && sender.id !== chrome.runtime.id) return;
      if (message?.type === 'KRISTA_PROVIDER_EVENT' && typeof message.event === 'string') {
        rpcPort?.postMessage({
          kind: 'event',
          event: message.event,
          data: message.data
        });
      }
    }
  );
})();
