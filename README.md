# KRISTA Browser Wallet (`@kristatech/browser-wallet`)

Manifest V3 Chrome / Brave / Edge extension wallet for **KristaTech (`KRISTA`)**.

## Capabilities

- **Popup & Side Panel**: Compact `396px` popup plus one-click expandable Side Panel (`chrome.sidePanel.open`) and context-menu triggers.
- **Ephemeral-Safe MV3 Background Service Worker**: Zero mutable globals; persists encrypted vaults in `chrome.storage.local`, restricts unlocked session secrets to `TRUSTED_CONTEXTS` inside `chrome.storage.session`, and uses `chrome.alarms` for automatic inactivity locking.
- **dApp Provider (`window.krista`)**: Scoped permission model (`krista_requestAccounts`, `krista_accounts`, `krista_getBalance`, `krista_getNetwork`, `krista_signMessage`, `krista_signPsbt`, `krista_sendTransaction`, `krista_disconnect`) backed by a dedicated confirmation popup (`approval/index.html`).
- **KRISTA Lock & Consensus Aware (Core v2.3.1.0 / Proto 71009)**: Protects PoL CLTV, Coin-Lock (250 KRISTA), and immature rewards, supports P2PKH (`KT...`), Native SegWit v0 (`kt1q...`), and Taproot (`kt1p...`), verifies SPV Merkle proofs, and includes the 17-language plain-language glossary from `@kristatech/sdk`.

## Commands

```bash
npm install
npm run icons       # Render 16/32/48/128 PNG icons via Pillow
npm run typecheck   # vue-tsc --noEmit
npm run build       # Build Vite HTML surfaces + esbuild SW & IIFE content scripts into dist/
npm test            # MV3 manifest/security audit + controller & SW-restart unit tests
npm run test:e2e    # Live E2E test against isolated kristatechd -regtest + ElectrumServer
```

Load unpacked in `chrome://extensions` by selecting the `dist/` directory after `npm run build`.
