import { describe, expect, it } from 'vitest';
import { getNativeBackTarget } from '../src/lib/nativeBack';

describe('getNativeBackTarget', () => {
  it('backs from invoice confirmation to its party', () => {
    expect(getNativeBackTarget('/party/42/confirm')).toBe('/party/42');
  });

  it('backs from a party to the home list', () => {
    expect(getNativeBackTarget('/party/42')).toBe('/');
  });

  it('backs from owner screens to the owner menu', () => {
    expect(getNativeBackTarget('/owner/rates')).toBe('/owner');
  });

  it('returns from the owner menu to the app home', () => {
    expect(getNativeBackTarget('/owner')).toBe('/');
  });

  it('uses the home screen as a safe fallback for unknown routes', () => {
    expect(getNativeBackTarget('/somewhere/unknown')).toBe('/');
  });

  it('leaves home-screen handling to the native minimize behavior', () => {
    expect(getNativeBackTarget('/')).toBeNull();
  });
});
