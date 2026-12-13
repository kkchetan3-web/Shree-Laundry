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
  restoreBackup
} from '../src/lib/dbHelpers';
import { formatINR, parseRupees, toPaise } from '../src/lib/money';
import { hashPin, verifyPin } from '../src/lib/security';

let partyId: number;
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

  it('shows only applicable active items and warns by representing missing rates as null', async () => {
    await db.partyItems.where('[partyId+itemId]').equals([partyId, itemIds[1]]).modify({ applicable: false });
    await db.rates.add({ partyId, itemId: itemIds[0], rate: 1250, status: 'active', updatedAt: Date.now() });
    await db.rates.add({ partyId, itemId: itemIds[2], rate: 500, status: 'inactive', updatedAt: Date.now() });

    const rows = await getBillingRows(partyId);
    expect(rows.find((row) => row.item.id === itemIds[1])).toBeUndefined();
    expect(rows.find((row) => row.item.id === itemIds[0])?.rate).toBe(1250);
    expect(rows.find((row) => row.item.id === itemIds[2])?.rate).toBeNull();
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

    await expect(
      createInvoice({
        partyId,
        invoiceNumber: 'MANUAL-001',
        invoiceTime: Date.now(),
        lines: [{ itemId: itemIds[0], description: 'Duvet cover single', quantity: 1, rate: 1 }]
      })
    ).rejects.toBeInstanceOf(DuplicateInvoiceError);
    expect(await db.invoices.where('invoiceNumber').equals('MANUAL-001').count()).toBe(1);
  });

  it('exports and restores a complete local backup', async () => {
    const backup = await exportBackup();
    const counts = {
      items: backup.items.length,
      parties: backup.parties.length,
      invoices: backup.invoices.length,
      invoiceItems: backup.invoiceItems.length
    };
    await db.parties.clear();
    await db.invoices.clear();
    await db.invoiceItems.clear();
    expect(await db.parties.count()).toBe(0);
    await restoreBackup(backup);
    expect(await db.items.count()).toBe(counts.items);
    expect(await db.parties.count()).toBe(counts.parties);
    expect(await db.invoices.count()).toBe(counts.invoices);
    expect(await db.invoiceItems.count()).toBe(counts.invoiceItems);
  });

  it('stores only a PIN hash and verifies the correct PIN', async () => {
    const hash = await hashPin('4826');
    expect(hash).not.toContain('4826');
    expect(await verifyPin('4826', hash)).toBe(true);
    expect(await verifyPin('0000', hash)).toBe(false);
    expect(await verifyPin('', hash)).toBe(false);
  });
});
