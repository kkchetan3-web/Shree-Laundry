import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { db, ShreeDB } from '../src/db/database';
import { ensureSeed, INITIAL_ITEMS } from '../src/db/seed';
import {
  addParty,
  addCatalogItem,
  createInvoice,
  deleteInvoiceWithPin,
  permanentlyDeleteInvoiceWithPin,
  restoreInvoiceWithPin,
  InvalidDeletePinError,
  DuplicateInvoiceError,
  exportBackup,
  getBillingRows,
  getPartyRateRows,
  InvalidInvoiceDataError,
  InvalidInvoiceNumberPinError,
  InvalidPaymentError,
  recordInvoicePayment,
  setInvoicePaymentChecklist,
  updateInvoiceNumberWithPin,
  restoreBackup,
  validateBackupData
} from '../src/lib/dbHelpers';
import { formatINR, parseRupees, parseRupeesStrict, toPaise } from '../src/lib/money';
import { hashPin, isLegacyPinHash, verifyPin } from '../src/lib/security';
import { normalizeQuantity, parseQuantityInput } from '../src/lib/quantity';
import { formatIST } from '../src/lib/time';
import { calculateFinancialTotals, calculateMonthlyFinance } from '../src/lib/finance';
import { currentISTDateKey, daysInMonth, isValidDateKey, istDateKey } from '../src/lib/financeDates';
import { suggestNextInvoiceNumber } from '../src/lib/invoiceNumbers';
import { createMonthlyBill, deleteMonthlyBill, getMonthlyBill, monthlyAmountInWords, monthlyBillPdfBlob, MONTHLY_DAY_COLUMN_CENTERS, MONTHLY_ITEM_ROW_CENTERS } from '../src/lib/monthlyBill';
import { monthlyBillDocxBlob } from '../src/lib/monthlyBillDocx';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';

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
    itemIds = (await db.items.orderBy('sequence').toArray()).filter((item) => (item.catalog ?? 'resort') === 'resort').map((item) => item.id!);
  });

  afterAll(() => {
    db.close();
  });

  it('seeds the 29 cash-memo rows exactly, leaving rows 24–29 blank', async () => {
    const items = (await db.items.orderBy('sequence').toArray()).filter((item) => (item.catalog ?? 'resort') === 'resort');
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

  it('writes monthly totals in Indian rupee words', () => {
    expect(monthlyAmountInWords(252000)).toBe('TWO THOUSAND FIVE HUNDRED AND TWENTY RUPEES ONLY');
    expect(monthlyAmountInWords(10050)).toBe('ONE HUNDRED RUPEES AND FIFTY PAISE ONLY');
    expect(monthlyAmountInWords(0)).toBe('ZERO RUPEES ONLY');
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

    const clientItem = await db.items.where('catalog').equals('client').first();
    expect(clientItem).toBeDefined();
    await db.rates.add({ partyId: otherPartyId, itemId: clientItem!.id!, rate: 2300, status: 'active', updatedAt: Date.now() });
    const otherRows = await getPartyRateRows(otherPartyId);
    expect(otherRows).toHaveLength(3);
    expect(otherRows.find((row) => row.item.id === clientItem!.id)?.rate).toBe(2300);
    expect(otherRows.find((row) => row.item.id === itemIds[0])).toBeUndefined();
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

    // New and legacy invoices remain unpaid until the user explicitly ticks received.
    const initialFinance = calculateMonthlyFinance({
      month: '2026-12', invoices: await db.invoices.toArray(), payments: await db.payments.toArray(),
      parties: await db.parties.toArray(), now: Date.now()
    });
    expect(initialFinance.invoices.find((entry) => entry.id === invoiceId)?.paymentState).toBe('unpaid');
    expect(initialFinance.received).toBe(0);
    // Checklist toggles are repeat-safe and only mark payment after an explicit tick.
    expect(await db.payments.where('invoiceId').equals(invoiceId).count()).toBe(0);
    await setInvoicePaymentChecklist(invoiceId, true);
    await setInvoicePaymentChecklist(invoiceId, true);
    expect(await db.payments.where('invoiceId').equals(invoiceId).count()).toBe(1);
    expect((await db.payments.where('invoiceId').equals(invoiceId).first())?.amount).toBe(4760);
    await setInvoicePaymentChecklist(invoiceId, false);
    const firstChecklistReceipt = await db.payments.where('invoiceId').equals(invoiceId).first();
    expect(firstChecklistReceipt?.reversedAt).toBeTypeOf('number');

    const firstReceipt = await recordInvoicePayment({
      invoiceId, amount: 1234, receivedDate: '2026-12-13', requestId: 'test-payment-request-1'
    });
    const repeatedReceipt = await recordInvoicePayment({
      invoiceId, amount: 1234, receivedDate: '2026-12-13', requestId: 'test-payment-request-1'
    });
    expect(repeatedReceipt.id).toBe(firstReceipt.id);
    await expect(recordInvoicePayment({
      invoiceId, amount: 4000, receivedDate: '2026-12-13', requestId: 'test-payment-request-2'
    })).rejects.toBeInstanceOf(InvalidPaymentError);
    const tomorrow = new Date(`${currentISTDateKey()}T00:00:00.000Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    await expect(recordInvoicePayment({
      invoiceId, amount: 1234, receivedDate: tomorrow.toISOString().slice(0, 10), requestId: 'test-payment-request-3'
    })).rejects.toBeInstanceOf(InvalidPaymentError);
    const finance = calculateMonthlyFinance({
      month: '2026-12', invoices: await db.invoices.toArray(), payments: await db.payments.toArray(),
      parties: await db.parties.toArray(), now: Date.now()
    });
    expect(finance.received).toBe(1234);
    expect(finance.invoices.find((entry) => entry.id === invoiceId)?.paymentState).toBe('partial');
    expect(finance.invoices.find((entry) => entry.id === invoiceId)?.balance).toBe(3526);
    expect(finance.days.find((entry) => entry.date === '2026-12-13')?.received).toBe(1234);
    expect(calculateFinancialTotals({
      invoices: await db.invoices.toArray(), payments: await db.payments.toArray(), parties: await db.parties.toArray(), partyId, month: '2026-12', now: Date.now()
    })).toMatchObject({ totalReceived: 1234, totalOutstanding: 3526, monthReceived: 1234, monthOutstanding: 3526 });
    await setInvoicePaymentChecklist(invoiceId, true); // Tick records only the remaining balance.
    const paidFinance = calculateMonthlyFinance({
      month: '2026-12', invoices: await db.invoices.toArray(), payments: await db.payments.toArray(),
      parties: await db.parties.toArray(), now: Date.now()
    });
    expect(paidFinance.invoices.find((entry) => entry.id === invoiceId)?.paymentState).toBe('paid');
    expect(paidFinance.invoices.find((entry) => entry.id === invoiceId)?.balance).toBe(0);
    expect(calculateFinancialTotals({
      invoices: await db.invoices.toArray(), payments: await db.payments.toArray(), parties: await db.parties.toArray(), partyId, month: '2026-12', now: Date.now()
    })).toMatchObject({ totalReceived: 4760, totalOutstanding: 0, monthReceived: 4760, monthOutstanding: 0 });
    await setInvoicePaymentChecklist(invoiceId, false);
    const preservedReceipts = await db.payments.where('invoiceId').equals(invoiceId).toArray();
    expect(preservedReceipts).toHaveLength(3);
    expect(preservedReceipts.filter((payment) => payment.reversedAt == null).map((payment) => payment.amount)).toEqual([1234]);
    expect(calculateFinancialTotals({
      invoices: await db.invoices.toArray(), payments: await db.payments.toArray(), parties: await db.parties.toArray(), partyId, month: '2026-12', now: Date.now()
    })).toMatchObject({ totalReceived: 1234, totalOutstanding: 3526 });
    await setInvoicePaymentChecklist(invoiceId, true);

    await expect(
      createInvoice({
        partyId,
        invoiceNumber: 'MANUAL-001',
        invoiceTime: Date.now(),
        lines: [{ itemId: itemIds[0], description: 'Duvet cover single', quantity: 1, rate: 1 }]
      })
    ).rejects.toBeInstanceOf(DuplicateInvoiceError);
    expect(await db.invoices.where('[partyId+invoiceNumber]').equals([partyId, 'MANUAL-001']).count()).toBe(1);

    const clientManualId = await createInvoice({
      partyId: otherPartyId,
      invoiceNumber: 'MANUAL-001',
      invoiceTime: Date.UTC(2026, 11, 13),
      lines: [{ itemId: itemIds[0], description: 'Client party snapshot', quantity: 1, rate: 250 }]
    });
    expect((await db.invoices.get(clientManualId))?.invoiceNumber).toBe('MANUAL-001');
    expect(await db.invoices.where('[partyId+invoiceNumber]').equals([otherPartyId, 'MANUAL-001']).count()).toBe(1);

    const clientSecondId = await createInvoice({
      partyId: otherPartyId,
      invoiceNumber: 'CLIENT-SECOND',
      invoiceTime: Date.UTC(2026, 11, 14),
      lines: [{ itemId: itemIds[1], description: 'Second client snapshot', quantity: 1, rate: 400 }]
    });
    await expect(updateInvoiceNumberWithPin(clientSecondId, 'MANUAL-001', '1234')).rejects.toBeInstanceOf(DuplicateInvoiceError);
    await expect(updateInvoiceNumberWithPin(clientSecondId, 'CLIENT-002', 'wrong')).rejects.toBeInstanceOf(InvalidInvoiceNumberPinError);
    await updateInvoiceNumberWithPin(clientSecondId, 'CLIENT-002', '1234');
    expect((await db.invoices.get(clientSecondId))?.invoiceNumber).toBe('CLIENT-002');
    expect((await db.invoiceItems.where('invoiceId').equals(clientSecondId).first())?.description).toBe('Second client snapshot');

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

  it('keeps resort and client catalogs separate and creates repeatable daily monthly sheets', async () => {
    const clientRows = await getBillingRows(otherPartyId);
    expect(clientRows.map((row) => row.item.description)).toEqual(['T-shirt', 'Shirt', 'Pants']);
    expect(clientRows.some((row) => row.item.id === itemIds[0])).toBe(false);
    expect((await getBillingRows(partyId)).some((row) => row.item.description === 'T-shirt')).toBe(false);

    await createInvoice({
      partyId,
      invoiceNumber: 'MONTHLY-TEST-001',
      invoiceTime: Date.UTC(2027, 0, 1, 20, 0),
      lines: [{ itemId: itemIds[0], description: 'Duvet cover single', quantity: 4, rate: 1250 }]
    });
    const firstSheet = await createMonthlyBill(partyId, '2027-01');
    const secondSheet = await createMonthlyBill(partyId, '2027-01');
    expect(firstSheet).not.toBe(secondSheet);
    const stored = await getMonthlyBill(firstSheet);
    expect(stored?.items).toHaveLength(29);
    expect(stored?.items[0].dailyQuantities[1]).toBe(4); // Jan 2 in IST
    expect(stored?.items[0].totalQuantity).toBe(4);
    expect(stored?.items[0].rowNumber).toBe(1);
    expect(stored?.items[0].description).toBe('Renamed later');
    expect(stored?.bill.totalAmount).toBe(4 * 9999);

    const decemberSheet = await createMonthlyBill(partyId, '2026-12');
    const december = await getMonthlyBill(decemberSheet);
    const duvet = december?.items.find((line) => line.itemId === itemIds[0]);
    expect(duvet?.dailyQuantities[12]).toBe(3); // Dec 13 invoice is placed in date column 13.
    expect(duvet?.rowNumber).toBe(1);
    expect(MONTHLY_DAY_COLUMN_CENTERS).toHaveLength(31);
    expect(MONTHLY_DAY_COLUMN_CENTERS[12]).toBe(386.25);
    expect(MONTHLY_ITEM_ROW_CENTERS).toHaveLength(29);
    expect(MONTHLY_ITEM_ROW_CENTERS[0]).toBe(114.375);
    expect(MONTHLY_ITEM_ROW_CENTERS[28]).toBe(443.625);

    const template = await readFile(new URL('../public/monthly-bill.pdf', import.meta.url));
    vi.stubGlobal('fetch', async () => new Response(template, { status: 200 }));
    try {
      const pdfBlob = await monthlyBillPdfBlob(decemberSheet);
      const pdf = await PDFDocument.load(await pdfBlob.arrayBuffer());
      expect(pdf.getPages()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
    const editableWord = await monthlyBillDocxBlob(decemberSheet);
    expect(editableWord.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(editableWord.size).toBeGreaterThan(5000);
    await deleteMonthlyBill(secondSheet);
    expect(await db.monthlyBills.get(secondSheet)).toBeUndefined();
    expect(await db.monthlyBillItems.where('billId').equals(secondSheet).count()).toBe(0);
    expect(await db.monthlyBills.get(firstSheet)).toBeDefined();
  });

  it('adds inventory items into the correct catalog and makes them available to matching parties', async () => {
    const resortItemId = await addCatalogItem('resort', 'Pool robe');
    const clientItemId = await addCatalogItem('client', 'Shorts');
    const resortItem = await db.items.get(resortItemId);
    const clientItem = await db.items.get(clientItemId);
    expect(resortItem).toMatchObject({ catalog: 'resort', rowNumber: 24, description: 'Pool robe' });
    expect(clientItem).toMatchObject({ catalog: 'client', rowNumber: 4, description: 'Shorts' });
    expect((await getBillingRows(partyId)).some((row) => row.item.id === resortItemId)).toBe(true);
    expect((await getBillingRows(otherPartyId)).some((row) => row.item.id === clientItemId)).toBe(true);
  });

  it('requires the owner PIN before permanently deleting invoice data', async () => {
    const invoiceId = await createInvoice({
      partyId,
      invoiceNumber: 'DELETE-PIN-TEST',
      invoiceTime: Date.UTC(2027, 2, 1),
      lines: [{ itemId: itemIds[0], description: 'Test item', quantity: 1, rate: 100 }]
    });
    await recordInvoicePayment({ invoiceId, amount: 50, receivedDate: currentISTDateKey(), requestId: 'delete-payment-test-1' });
    await expect(deleteInvoiceWithPin(invoiceId, 'wrong')).rejects.toBeInstanceOf(InvalidDeletePinError);
    expect(await db.invoices.get(invoiceId)).toBeDefined();
    await deleteInvoiceWithPin(invoiceId, '1234');
    expect((await db.invoices.get(invoiceId))?.deletedAt).toBeTypeOf('number');
    expect(await db.invoiceItems.where('invoiceId').equals(invoiceId).count()).toBe(1);
    expect(await db.payments.where('invoiceId').equals(invoiceId).count()).toBe(1);
    const deletedInvoiceFinance = calculateFinancialTotals({
      invoices: [(await db.invoices.get(invoiceId))!], payments: await db.payments.where('invoiceId').equals(invoiceId).toArray(), parties: await db.parties.toArray()
    });
    expect(deletedInvoiceFinance).toMatchObject({ totalReceived: 0, totalOutstanding: 0 });
    await expect(setInvoicePaymentChecklist(invoiceId, true)).rejects.toBeInstanceOf(InvalidPaymentError);
    await restoreInvoiceWithPin(invoiceId, '1234');
    expect((await db.invoices.get(invoiceId))?.deletedAt).toBeUndefined();
    expect(await db.invoiceItems.where('invoiceId').equals(invoiceId).count()).toBe(1);
    expect(await db.payments.where('invoiceId').equals(invoiceId).count()).toBe(1);
    const restoredInvoiceFinance = calculateFinancialTotals({
      invoices: [(await db.invoices.get(invoiceId))!], payments: await db.payments.where('invoiceId').equals(invoiceId).toArray(), parties: await db.parties.toArray()
    });
    expect(restoredInvoiceFinance).toMatchObject({ totalReceived: 50, totalOutstanding: 50 });
    await deleteInvoiceWithPin(invoiceId, '1234');
    await permanentlyDeleteInvoiceWithPin(invoiceId, '1234');
    expect(await db.invoices.get(invoiceId)).toBeUndefined();
    expect(await db.invoiceItems.where('invoiceId').equals(invoiceId).count()).toBe(0);
    expect(await db.payments.where('invoiceId').equals(invoiceId).count()).toBe(0);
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
      payments: backup.payments?.length ?? 0,
      templates: backup.templates.length,
      settings: backup.settings.length
    };
    expect(backup.version).toBe(3);
    expect(backup.payments.length).toBeGreaterThanOrEqual(4);
    expect(backup.payments.filter((payment: any) => payment.reversedAt != null).length).toBeGreaterThanOrEqual(2);
    expect(validateBackupData(backup)).toBe(true);
    const cancelledInvoiceBackup = structuredClone(backup) as any;
    cancelledInvoiceBackup.invoices.find((invoice: any) => invoice.invoiceNumber === 'MANUAL-001').status = 'cancelled';
    expect(validateBackupData(cancelledInvoiceBackup)).toBe(true); // Preserve linked receipt history; calculations exclude it.
    const malformed = structuredClone(backup) as any;
    malformed.payments.find((payment: any) => payment.reversedAt === undefined).amount += 100000;
    expect(validateBackupData(malformed)).toBe(false);
    const malformedAgain = structuredClone(backup) as any;
    malformedAgain.templates[0].width = 0;
    expect(validateBackupData(malformedAgain)).toBe(false);
    await expect(restoreBackup(malformedAgain)).rejects.toBeTruthy();
    expect(await db.parties.count()).toBe(counts.parties);
    await db.parties.clear();
    await db.invoices.clear();
    await db.invoiceItems.clear();
    await db.payments.clear();
    expect(await db.parties.count()).toBe(0);
    await restoreBackup(backup);
    expect(await db.business.count()).toBe(counts.business);
    expect(await db.items.count()).toBe(counts.items);
    expect(await db.parties.count()).toBe(counts.parties);
    expect(await db.partyItems.count()).toBe(counts.partyItems);
    expect(await db.rates.count()).toBe(counts.rates);
    expect(await db.invoices.count()).toBe(counts.invoices);
    expect(await db.invoiceItems.count()).toBe(counts.invoiceItems);
    expect(await db.payments.count()).toBe(counts.payments);
    expect(await db.templates.count()).toBe(counts.templates);
    expect(await db.settings.count()).toBe(counts.settings);
    expect((await db.rates.toArray()).map((rate) => [rate.partyId, rate.itemId, rate.rate])).toEqual(
      backup.rates.map((rate: any) => [rate.partyId, rate.itemId, rate.rate])
    );
    expect((await db.templates.get('default'))?.fields).toEqual((backup.templates[0] as any).fields);
    expect((await db.settings.get('settings'))?.pinHash).toBe((backup.settings[0] as any).pinHash);

    const legacyV2 = structuredClone(backup) as any;
    legacyV2.version = 2;
    delete legacyV2.payments;
    await restoreBackup(legacyV2);
    expect(await db.invoices.count()).toBe(counts.invoices);
    expect(await db.payments.count()).toBe(0); // Never infer payment from old invoice records.
    await restoreBackup(backup);
    expect(await db.payments.count()).toBe(counts.payments);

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


describe('IST finance periods and database migration', () => {
  it('suggests the next padded numeric invoice number within a party series', () => {
    expect(suggestNextInvoiceNumber([])).toBe('01');
    expect(suggestNextInvoiceNumber(['01', '02', '03'])).toBe('04');
    expect(suggestNextInvoiceNumber(['009'])).toBe('010');
    expect(suggestNextInvoiceNumber(['INV-A', 'CASH-7'])).toBe('01');
  });

  it('uses IST day boundaries and correct leap-year month lengths', () => {
    expect(istDateKey(Date.UTC(2026, 10, 30, 19, 0))).toBe('2026-12-01');
    expect(istDateKey(Date.UTC(2026, 11, 31, 18, 29))).toBe('2026-12-31');
    expect(daysInMonth('2024-02')).toBe(29);
    expect(daysInMonth('2025-02')).toBe(28);
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2025-02-29')).toBe(false);
  });

  it('separates billed-by-invoice-date from collected-by-receipt-date and groups both party types', () => {
    const invoices = [
      { id: 1, invoiceNumber: 'R-1', partyId: 10, invoiceTime: Date.UTC(2024, 1, 5, 4), totalQuantity: 1, grandTotal: 1000, status: 'confirmed' as const, createdAt: 1 },
      { id: 2, invoiceNumber: 'C-1', partyId: 20, invoiceTime: Date.UTC(2024, 1, 29, 4), totalQuantity: 1, grandTotal: 2000, status: 'confirmed' as const, createdAt: 2 },
      { id: 3, invoiceNumber: 'R-OLD', partyId: 10, invoiceTime: Date.UTC(2024, 0, 10, 4), totalQuantity: 1, grandTotal: 500, status: 'confirmed' as const, createdAt: 3 },
      { id: 4, invoiceNumber: 'C-CANCELLED', partyId: 20, invoiceTime: Date.UTC(2024, 1, 12, 4), totalQuantity: 1, grandTotal: 700, status: 'cancelled' as const, createdAt: 4 }
    ];
    const payments = [
      { id: 1, invoiceId: 1, requestId: 'fixture-payment-1', amount: 200, receivedDate: '2024-02-06', createdAt: 1 },
      { id: 2, invoiceId: 3, requestId: 'fixture-payment-2', amount: 150, receivedDate: '2024-02-10', createdAt: 2 },
      { id: 3, invoiceId: 2, requestId: 'fixture-payment-3', amount: 2000, receivedDate: '2024-03-01', createdAt: 3 },
      { id: 4, invoiceId: 1, requestId: 'fixture-payment-1', amount: 200, receivedDate: '2024-02-06', createdAt: 4 },
      { id: 5, invoiceId: 4, requestId: 'fixture-payment-cancelled', amount: 300, receivedDate: '2024-02-12', createdAt: 5 },
      { id: 6, invoiceId: 3, requestId: 'fixture-payment-previous-month', amount: 50, receivedDate: '2024-01-20', createdAt: 6 }
    ];
    const parties = [
      { id: 10, name: 'Deactivated resort with balance', type: 'resort' as const, status: 'inactive' as const, createdAt: 1 },
      { id: 20, name: 'Client', type: 'client' as const, status: 'active' as const, createdAt: 2 }
    ];
    const result = calculateMonthlyFinance({ month: '2024-02', invoices, payments, parties, now: Date.UTC(2024, 1, 29, 15) });
    expect(result.billed).toBe(3000);
    expect(result.received).toBe(350);
    expect(result.outstandingIssued).toBe(2800);
    expect(result.outstandingAll).toBe(3100);
    expect(result.days.find((day) => day.date === '2024-02-29')?.billed).toBe(2000);
    expect(result.parties.find((party) => party.partyType === 'resort')).toMatchObject({ billed: 1000, received: 350, outstandingIssued: 800 });
    expect(result.parties.find((party) => party.partyType === 'client')).toMatchObject({ billed: 2000, received: 0, outstandingIssued: 2000 });
    const overall = calculateFinancialTotals({ month: '2024-02', invoices, payments, parties, now: Date.UTC(2024, 1, 29, 15) });
    const resort = calculateFinancialTotals({ month: '2024-02', invoices, payments, parties, partyId: 10, now: Date.UTC(2024, 1, 29, 15) });
    const client = calculateFinancialTotals({ month: '2024-02', invoices, payments, parties, partyId: 20, now: Date.UTC(2024, 1, 29, 15) });
    expect(overall).toMatchObject({ totalReceived: 400, totalOutstanding: 3100, monthReceived: 350, monthOutstanding: 2800 });
    expect(resort).toMatchObject({ totalReceived: 400, totalOutstanding: 1100, monthReceived: 350, monthOutstanding: 800 });
    expect(overall.monthReceived).toBe(result.received);
    expect(overall.totalOutstanding).toBe(result.outstandingAll);
    expect(overall.totalReceived).toBe(resort.totalReceived + client.totalReceived);
    expect(overall.totalOutstanding).toBe(resort.totalOutstanding + client.totalOutstanding);
  });

  it('upgrades a version 2 database without changing invoices or inferring payments', async () => {
    const name = `shree-laundry-migration-${Date.now()}`;
    const legacy = new Dexie(name);
    legacy.version(2).stores({
      business: 'id', parties: '++id, type, status, name', items: '++id, catalog, rowNumber, sequence, active',
      partyItems: '++id, partyId, itemId, [partyId+itemId]', rates: '++id, partyId, itemId, [partyId+itemId]',
      invoices: '++id, invoiceNumber, partyId, status, invoiceTime', invoiceItems: '++id, invoiceId, itemId',
      templates: 'id', settings: 'id', monthlyBills: '++id, partyId, month, createdAt', monthlyBillItems: '++id, billId, itemId'
    });
    const oldInvoiceId = await legacy.table('invoices').add({
      invoiceNumber: 'OLD-INV', partyId: 1, invoiceTime: Date.UTC(2024, 0, 1),
      totalQuantity: 1, grandTotal: 500, status: 'confirmed', createdAt: Date.UTC(2024, 0, 1)
    });
    await legacy.close();
    const migrated = new ShreeDB(name);
    await migrated.open();
    expect(await migrated.invoices.get(oldInvoiceId as number)).toMatchObject({ invoiceNumber: 'OLD-INV', grandTotal: 500 });
    expect(await migrated.payments.count()).toBe(0);
    await migrated.close();
    await Dexie.delete(name);
  });
});
