// Owner PIN handling. The raw PIN is never stored or logged; only a salted
// SHA-256 hash lives in the database.

const SALT = 'shree-laundry::owner::pin::v1';

export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(SALT + pin);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyPin(pin: string, expectedHash: string): Promise<boolean> {
  if (!pin) return false;
  const h = await hashPin(pin);
  return h === expectedHash;
}
