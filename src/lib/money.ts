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
export function formatINR(paise: number): string {
  const rupees = paise / 100;
  return (
    '₹' +
    rupees.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  );
}

// Compact form for tight spaces, e.g. "₹1,234.56" still, but no symbol option.
export function formatINRPlain(paise: number): string {
  const rupees = paise / 100;
  return rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}
