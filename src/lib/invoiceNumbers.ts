/** Suggest the next numeric invoice number within one party's own invoice series. */
export function suggestNextInvoiceNumber(existingNumbers: string[]): string {
  const normalized = new Set(existingNumbers.map((value) => value.trim()));
  const numeric = existingNumbers.map((value) => value.trim()).filter((value) => /^\d+$/.test(value));
  let nextValue = numeric.length ? numeric.reduce((maximum, value) => BigInt(value) > maximum ? BigInt(value) : maximum, 0n) + 1n : 1n;
  const width = Math.max(2, ...numeric.map((value) => value.length));
  let candidate = nextValue.toString().padStart(width, '0');
  while (normalized.has(candidate)) {
    nextValue += 1n;
    candidate = nextValue.toString().padStart(width, '0');
  }
  return candidate;
}
