import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/database';
import { ensureSeed, INITIAL_ITEMS } from '../src/db/seed';
import {
  addParty,
  createInvoice,
  DuplicateInvoiceError,
  exportBackup,
  getBillingRows,
  getPartyRateRows,
  InvalidInvoiceDataError,
  restoreBackup,
  validateBackupData
} from '../src/lib/dbHelpers';
import { formatINR, parseRupees, parseRupeesStrict, toPaise } from '../src/lib/money';
import { hashPin, isLegacyPinHash, verifyPin } from '../src/lib/security';
import { normalizeQuantity, parseQuantityInput } from '../src/lib/quantity';
import { formatIST } from '../src/lib/time';

let partyId: number;
let otherPartyId: number;
let itemIds: number[];

describe('core billing and data rules (IndexedDB)', () => {
  beforeAll(async () => {
    await db.open();
    await ensureSeed();
    const party = await addParty({
      type: 'resort',
      name: 'Automated Test Resort',
      status: 'active',
      createdAt: Date.now()
    });
    partyId = party;
    otherPartyId = await addParty({
      type: 'client',
      name: 'Automated Test Client',
      status: 'active',
      createdAt: Date.now()
    });
    itemIds = (await db.items.orderBy('sequence').toArray()).map((item) => item.id!);
  });

  afterAll(() => {
    db.close();
  });

  it('seeds the 29 cash-memo rows exactly, leaving rows 24–29 blank', async () => {
    const items = await db.items.orderBy('sequence').toArray();
    expect(items).toHaveLength(29);
    expect(items.map((item) => item.description)).toEqual(INITIAL_ITEMS);
    expect(items.slice(23).map((item) => item.description)).toEqual(['', '', '', '', '', '']);
    expect(items[16].description).toBe('Shier curtain');
    expect(items[11].description).toBe('Bed Cover');
    expect((await db.business.get('business'))?.proprietor).toBe('S. M. Dhargalkar');
  });

  it('uses integer paise conversions and formats INR', () => {
    expect(toPaise(12.34)).toBe(1234);
    expect(parseRupees('80.5')).toBe(8050);
    expect(parseRupees('not money')).toBe(0);
    expect(formatINR(123456)).toBe('₹1,234.56');
  });

  it('formats invoice timestamps in India Standard Time', () => {
    const parts = formatIST(Date.UTC(2026, 11, 13, 0, 0));
    expect(parts.date).toBe('13/12/2026');
    expect(parts.time).toMatch(/05:30/);
  });

  it('normalizes manual quantity entry to whole non-negative values', () => {
    expect(parseQuantityInput('12')).toBe(12);
    expect(parseQuantityInput('12.9')).toBe(12);
    expect(parseQuantityInput('-3')).toBe(0);
    expect(parseQuantityInput('not a number')).toBe(0);
    expect(normalizeQuantity(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeQuantity(Number.MAX_SAFE_INTEGER + 1)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('strictly parses non-negative rupee rates to paise', () => {
    expect(parseRupeesStrict('80.5')).toBe(8050);
    expect(parseRupeesStrict('0')).toBe(0);
    expect(parseRupeesStrict('-2')).toBeNull();
    expect(parseRupeesStrict('3.456')).toBeNull();
    expect(parseRupeesStrict('2rupees')).toBeNull();
    expect(parseRupeesStrict('99999999999999999')).toBeNull();
  });

  it('shows only applicable active items and warns by representing missing rates as null', async () => {
    await db.partyItems.where('[partyId+itemId]').equals([partyId, itemIds[1]]).modify({ applicable: false });
    await db.rates.add({ partyId, itemId: itemIds[0], rate: 1250, status: 'active', updatedAt: Date.now() });
    await db.rates.add({ partyId, itemId: itemIds[2], rate: 500, status: 'inactive', updatedAt: Date.now() });

    const rows = await getBillingRows(partyId);
    expect(rows.find((row) => row.item.id === itemIds[1])).toBeUndefined();
    expect(rows.find((row) => row.item.id === itemIds[0])?.rate).toBe(1250);
    expect(rows.find((row) => row.item.id === itemIds[2])?.rate).toBeNull();

    await db.rates.add({ partyId: otherPartyId, itemId: itemIds[0], rate: 2300, status: 'active', updatedAt: Date.now() });
    const otherRows = await getPartyRateRows(otherPartyId);
    expect(otherRows.find((row) => row.item.id === itemIds[0])?.rate).toBe(2300);
    expect(rows.find((row) => row.item.id === itemIds[0])?.rate).toBe(1250);
  });

  it('creates invoice snapshots with exact totals in paise and rejects duplicate numbers without overwrite', async () => {
    const invoiceId = await createInvoice({
      partyId,
      invoiceNumber: '  MANUAL-001  ',
      invoiceTime: Date.UTC(2026, 11, 13),
      lines: [
        { itemId: itemIds[0], description: 'Duvet cover single', quantity: 3, rate: 1250 },
        { itemId: itemIds[2], description: 'Bedsheet single', quantity: 2, rate: 505 }
      ]
    });

    const invoice = await db.invoices.get(invoiceId);
    const lines = await db.invoiceItems.where('invoiceId').equals(invoiceId).toArray();
    expect(invoice?.invoiceNumber).toBe('MANUAL-001');
    expect(invoice?.totalQuantity).toBe(5);
    expect(invoice?.grandTotal).toBe(4760);
    expect(lines.map((line) => line.amount)).toEqual([3750, 1010]);

    await db.items.update(itemIds[0], { description: 'Renamed later' });
    await db.rates.where('[partyId+itemId]').equals([partyId, itemIds[0]]).modify({ rate: 9999 });
    const savedLine = await db.invoiceItems.where('invoiceId').equals(invoiceId).first();
    expect(savedLine?.description).toBe('Duvet cover single');
    expect(savedLine?.rate).toBe(1250);
    expect(savedLine?.amount).toBe(3750);
    expect(savedLine?.rowNumber).toBe(1);

    await expect(
      createInvoice({
        partyId,
        invoiceNumber: 'MANUAL-001',
        invoiceTime: Date.now(),
        lines: [{ itemId: itemIds[0], description: 'Duvet cover single', quantity: 1, rate: 1 }]
      })
    ).rejects.toBeInstanceOf(DuplicateInvoiceError);
    expect(await db.invoices.where('invoiceNumber').equals('MANUAL-001').count()).toBe(1);

    const largeId = await createInvoice({
      partyId,
      invoiceNumber: 'LARGE-001',
      invoiceTime: Date.UTC(2026, 11, 13),
      lines: [{ itemId: itemIds[4], description: 'A deliberately long item description '.repeat(4), quantity: 2_000_000, rate: 12345 }]
    });
    const large = await db.invoices.get(largeId);
    expect(large?.totalQuantity).toBe(2_000_000);
    expect(large?.grandTotal).toBe(24_690_000_000);

    await expect(
      createInvoice({
        partyId,
        invoiceNumber: 'INVALID-001',
        invoiceTime: Date.now(),
        lines: [{ itemId: itemIds[0], description: 'bad quantity', quantity: -1, rate: 200 }]
      })
    ).rejects.toBeInstanceOf(InvalidInvoiceDataError);
    expect(await db.invoices.where('invoiceNumber').equals('INVALID-001').count()).toBe(0);

    const history = await db.invoices.where('partyId').equals(partyId).reverse().toArray();
    expect(history.map((invoice) => invoice.invoiceNumber)).toContain('MANUAL-001');
    expect(history.map((invoice) => invoice.invoiceNumber)).toContain('LARGE-001');
  });

  it('exports and restores a complete local backup', async () => {
    const backup = await exportBackup();
    const counts = {
      business: backup.business.length,
      parties: backup.parties.length,
      items: backup.items.length,
      partyItems: backup.partyItems.length,
      rates: backup.rates.length,
      invoices: backup.invoices.length,
      invoiceItems: backup.invoiceItems.length,
      templates: backup.templates.length,
      settings: backup.settings.length
    };
    expect(validateBackupData(backup)).toBe(true);
    const malformed = structuredClone(backup) as any;
    malformed.templates[0].fields[0].x = 3;
    expect(validateBackupData(malformed)).toBe(false);
    await expect(restoreBackup(malformed)).rejects.toBeTruthy();
    expect(await db.parties.count()).toBe(counts.parties);
    await db.parties.clear();
    await db.invoices.clear();
    await db.invoiceItems.clear();
    expect(await db.parties.count()).toBe(0);
    await restoreBackup(backup);
    expect(await db.business.count()).toBe(counts.business);
    expect(await db.items.count()).toBe(counts.items);
    expect(await db.parties.count()).toBe(counts.parties);
    expect(await db.partyItems.count()).toBe(counts.partyItems);
    expect(await db.rates.count()).toBe(counts.rates);
    expect(await db.invoices.count()).toBe(counts.invoices);
    expect(await db.invoiceItems.count()).toBe(counts.invoiceItems);
    expect(await db.templates.count()).toBe(counts.templates);
    expect(await db.settings.count()).toBe(counts.settings);
    expect((await db.rates.toArray()).map((rate) => [rate.partyId, rate.itemId, rate.rate])).toEqual(
      backup.rates.map((rate: any) => [rate.partyId, rate.itemId, rate.rate])
    );
    expect((await db.templates.get('default'))?.fields).toEqual((backup.templates[0] as any).fields);
    expect((await db.settings.get('settings'))?.pinHash).toBe((backup.settings[0] as any).pinHash);

    db.close();
    await db.open();
    expect(await db.invoices.count()).toBe(counts.invoices);
    expect(await db.rates.count()).toBe(counts.rates);
  });

  it('uses salted PBKDF2 PIN hashes and supports legacy hash migration', async () => {
    const hash = await hashPin('4826');
    expect(hash.startsWith('pbkdf2-sha256$210000$')).toBe(true);
    expect(hash).not.toContain('4826');
    expect(await hashPin('4826')).not.toBe(hash);
    expect(await verifyPin('4826', hash)).toBe(true);
    expect(await verifyPin('0000', hash)).toBe(false);
    expect(await verifyPin('', hash)).toBe(false);

    const legacyDigest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode('shree-laundry::owner::pin::v1' + '1234')
    );
    const legacyHash = Array.from(new Uint8Array(legacyDigest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(isLegacyPinHash(legacyHash)).toBe(true);
    expect(await verifyPin('1234', legacyHash)).toBe(true);
    expect(await verifyPin('0000', legacyHash)).toBe(false);
  });
});
