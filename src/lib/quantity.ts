// Quantity entry is always a whole, non-negative integer. Invalid browser input
// temporarily resolves to the minimum instead of contaminating invoice totals.
export function normalizeQuantity(value: number, min = 0): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(min, Math.floor(value)));
}

export function parseQuantityInput(input: string, min = 0): number {
  if (!input.trim()) return min;
  return normalizeQuantity(Number(input), min);
}
