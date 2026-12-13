// Money helpers. Everything internal is INTEGER PAISE.
// 1 rupee = 100 paise. This avoids floating-point rounding bugs.

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

// Parse a rupee amount typed by the user ("80", "80.5", "80.00") -> paise.
export function parseRupees(input: string): number {
  const n = parseFloat(input.trim());
  if (isNaN(n) || n < 0) return 0;
  return toPaise(n);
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
