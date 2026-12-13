// Money helpers. Everything internal is INTEGER PAISE.
// 1 rupee = 100 paise. This avoids floating-point rounding bugs.

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

// Strictly parse user-entered rupees to integer paise. Reject malformed input,
// negative values, excess decimal places, and values beyond safe integer range.
export function parseRupeesStrict(input: string): number | null {
  const value = input.trim();
  if (!/^\d+(?:\.\d{0,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0') || '0');
  return Number.isSafeInteger(paise) ? paise : null;
}

// Compatibility helper for non-form callers: invalid values become zero.
export function parseRupees(input: string): number {
  return parseRupeesStrict(input) ?? 0;
}

// Format paise as Indian currency, e.g. 8000 -> "₹80.00", 123456 -> "₹1,234.56"
function formatPaiseExact(paise: number): string {
  if (!Number.isSafeInteger(paise)) return '0.00';
  const absolute = Math.abs(paise);
  const rupees = Math.floor(absolute / 100).toLocaleString('en-IN');
  const cents = String(absolute % 100).padStart(2, '0');
  return `${paise < 0 ? '-' : ''}${rupees}.${cents}`;
}

export function formatINR(paise: number): string {
  return `₹${formatPaiseExact(paise)}`;
}

// Compact form for tight spaces, without the currency symbol.
export function formatINRPlain(paise: number): string {
  return formatPaiseExact(paise);
}
