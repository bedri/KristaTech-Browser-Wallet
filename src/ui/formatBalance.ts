/**
 * Formatting helpers for KRISTA balances, fee rates, and identifiers.
 * Pure string/BigInt formatting — never uses floating-point arithmetic for amounts.
 */

export interface SplitBalance {
  readonly whole: string;
  readonly fraction: string;
}

/**
 * Splits a KRISTA decimal amount string into grouped integer digits and an
 * 8-decimal fractional suffix (e.g. "14820.5" -> { whole: "14,820", fraction: ".50000000" }).
 */
export function splitKristaBalance(kristaStr: string): SplitBalance {
  const clean = (kristaStr ?? '').trim();
  if (!clean) {
    return { whole: '0', fraction: '.00000000' };
  }

  const negative = clean.startsWith('-');
  const unsigned = negative ? clean.slice(1) : clean;
  const [rawInt = '0', rawFrac = ''] = unsigned.split('.');
  const digits = rawInt.replace(/\D/g, '') || '0';
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracDigits = rawFrac.replace(/\D/g, '').slice(0, 8).padEnd(8, '0');

  return {
    whole: `${negative ? '-' : ''}${grouped}`,
    fraction: `.${fracDigits}`
  };
}

/**
 * Truncates long addresses or TXIDs cleanly in the middle for compact UI chips.
 */
export function shortenMiddle(value: string, head = 7, tail = 5): string {
  const s = (value ?? '').trim();
  if (!s) return '';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

/**
 * Converts a sat/KB fee string from CachedBalanceSnapshot into sat/vB display string.
 */
export function formatSatPerByte(satPerKbStr?: string | null): string {
  if (!satPerKbStr) return '—';
  try {
    const satPerKb = BigInt(satPerKbStr.trim());
    if (satPerKb <= 0n) return '0.0';
    const tenths = (satPerKb * 10n) / 1000n;
    const whole = tenths / 10n;
    const rem = tenths % 10n;
    return `${whole.toString()}.${rem.toString()}`;
  } catch {
    return '—';
  }
}

/**
 * Extracts a clean hostname from an Electrum WebSocket URL for compact display.
 */
export function extractHostFromUrl(url?: string | null): string {
  const raw = (url ?? '').trim();
  if (!raw) return 'offline';
  try {
    const parsed = new URL(raw);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return raw.replace(/^wss?:\/\//i, '').split('/')[0] || raw;
  }
}
