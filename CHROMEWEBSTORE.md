# Chrome Web Store Listing — KRISTA Wallet

> Last Updated: 2026-11-22

## Store Listing

**Extension Name**
KRISTA Wallet

**Short Description**
Non-custodial KristaTech (KRISTA) wallet with fast balance sync, lock protection, website signing, and 17-language beginner glossary.

**Detailed Description**
Manage, send, and receive KristaTech (KRISTA) directly from your browser in seconds without downloading the full blockchain.

Key Features
Instant setup with 12 or 24 recovery words, key import, or read-only tracking.
Clear balance separation between spendable funds, time-locked staking rewards, and pending transfers so locked coins are never spent accidentally.
Full support for standard (`KT...`), Native SegWit v0 (`kt1q...`), smart contract / Taproot (`kt1p...`), and hardware-style offline transaction workflows.
Independent payment proof verification so every incoming payment can be confirmed trustlessly.
Built-in side panel mode for comfortable reading while browsing connected decentralized apps.
Approve website connection, message signing, and transfer requests inside a dedicated confirmation window showing exact amounts and network fees before anything leaves your device.
Built-in plain-language KRISTA handbook localized in 17 languages.

Privacy & Security
Your recovery phrase and private keys are encrypted locally with your vault password and never leave your browser.

**Category**
Productivity

**Single Purpose**
Provide a non-custodial browser wallet and secure transaction signer for the KristaTech (KRISTA) network.

**Primary Language**
English (with 17-language UI and terminology guide)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Toolbar Icon (Small) | 16×16 / 32×32 / 48×48 PNG | ✅ Ready | `public/icons/icon-{16,32,48}.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Capture before CWS upload | `docs/screenshots/overview.png` |
| Privacy Policy URL [REQUIRED] | Public HTTPS URL | ⬜ Publish before CWS upload | `https://kristatech.org/privacy/wallet-extension` |

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores the user's locally encrypted wallet vault, network preferences, connected website allowlist, and temporary locked-session timeout state inside browser extension storage. |
| `alarms` | permissions | Runs a background inactivity timer so the unlocked wallet automatically locks after the user's configured timeout even when popup windows are closed. |
| `sidePanel` | permissions | Allows users to open the full wallet view alongside decentralized websites from the popup action or right-click menu. |
| `contextMenus` | permissions | Adds two right-click convenience items: opening the KRISTA side panel and validating whether highlighted text on a webpage is a valid KRISTA address. |
| `https://*.kristalteknoloji.com/*`, `https://*.kristatech.org/*`, `https://*.572133.club/*`, `http://127.0.0.1/*`, `http://localhost/*` | host_permissions | Connects the wallet's `window.krista` signing provider to official KristaTech web portals and local developer instances when the user explicitly visits those sites and approves a connection. |

## Privacy & Data Use

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Financial / account credentials | No | No | Keys are encrypted locally; only public addresses/scripthashes are queried against the user's selected Electrum/Explorer node | No |
| Web history / activity | No | No | N/A | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Packaging Notes

Zip the contents of `dist/` only (`cd dist && zip -r ../krista-wallet-mv3.zip .`), excluding `node_modules/`, `.git/`, `src/`, `tests/`, `scripts/`, and `CHROMEWEBSTORE.md`.

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-11-22 | Initial Manifest V3 release with Popup, Side Panel, SPV verification, dApp approval flow, and 17-language glossary | Draft |
