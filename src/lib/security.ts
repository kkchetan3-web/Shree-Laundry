// Owner PIN verifier. New PINs use PBKDF2-SHA-256 with an independent random
// salt. The legacy fixed-salt SHA-256 format remains verifiable so existing
// local databases can be upgraded after their next successful unlock.
const LEGACY_SALT = 'shree-laundry::owner::pin::v1';
const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_PREFIX = 'pbkdf2-sha256';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt.buffer as ArrayBuffer, iterations },
    material,
    256
  );
  return new Uint8Array(bits);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function isLegacyPinHash(hash: string): boolean {
  return /^[0-9a-f]{64}$/i.test(hash);
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derive(pin, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

async function legacyHashPin(pin: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(LEGACY_SALT + pin);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export async function verifyPin(pin: string, expectedHash: string): Promise<boolean> {
  if (!pin || !expectedHash) return false;
  if (isLegacyPinHash(expectedHash)) {
    const expected = fromHex(expectedHash);
    return expected !== null && constantTimeEqual(await legacyHashPin(pin), expected);
  }

  const [prefix, iterationsRaw, saltRaw, hashRaw] = expectedHash.split('$');
  const iterations = Number(iterationsRaw);
  const salt = fromHex(saltRaw ?? '');
  const expected = fromHex(hashRaw ?? '');
  if (
    prefix !== PBKDF2_PREFIX ||
    !Number.isInteger(iterations) ||
    iterations < 100_000 ||
    iterations > 1_000_000 ||
    !salt || salt.length < 16 ||
    !expected || expected.length !== 32
  ) {
    return false;
  }
  return constantTimeEqual(await derive(pin, salt, iterations), expected);
}
