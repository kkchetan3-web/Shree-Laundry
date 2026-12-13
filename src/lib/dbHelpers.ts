import { db } from '../db/database';
import type { BillingRow, InvoiceItem, InvoicePayment, Party, PartyType } from '../db/types';
import { currentISTDateKey, isValidDateKey } from './financeDates';
import { verifyPin } from './security';

// Returns active items with the party's applicability and rate configuration.
// Missing party-item configuration defaults to applicable for legacy records.
export async function getPartyRateRows(partyId: number): Promise<BillingRow[]> {
  const party = await db.parties.get(partyId);
  if (!party) return [];
  const allItems = (await db.items.orderBy('sequence').toArray()).filter(
    (item) => (item.catalog ?? 'resort') === party.type
  );
  const partyItems = await db.partyItems.where('partyId').equals(partyId).toArray();
  const paMap = new Map(partyItems.map((p) => [p.itemId, p]));
  const rates = await db.rates.where('partyId').equals(partyId).toArray();
  const rateMap = new Map(rates.map((r) => [r.itemId, r]));

  return allItems.filter((item) => item.active).map((item) => {
    const pa = paMap.get(item.id!);
    const rate = rateMap.get(item.id!);
    return {
      item,
      applicable: pa ? pa.applicable : true,
      rate: rate && rate.status === 'active' ? rate.rate : null,
      rateStatus: rate ? rate.status : null
    };
  });
}

// Billing shows only globally active items that apply to this party.
export async function getBillingRows(partyId: number): Promise<BillingRow[]> {
  return (await getPartyRateRows(partyId)).filter((row) => row.applicable);
}

export async function addCatalogItem(catalog: PartyType, rawDescription: string): Promise<number> {
  const description = rawDescription.trim();
  if (!description || description.length > 80) throw new Error('INVALID_ITEM_DESCRIPTION');

  return db.transaction('rw', db.items, db.parties, db.partyItems, db.rates, async () => {
    const catalogItems = (await db.items.toArray()).filter(
      (item) => (item.catalog ?? 'resort') === catalog
    );
    if (catalogItems.some((item) => item.description.trim().toLowerCase() === description.toLowerCase())) {
      throw new Error('DUPLICATE_ITEM_DESCRIPTION');
    }

    const blank = catalogItems
      .filter((item) => !item.description.trim())
      .sort((a, b) => Number(b.active) - Number(a.active) || a.rowNumber - b.rowNumber)[0];
    const occupiedRows = new Set(catalogItems.map((item) => item.rowNumber));
    let rowNumber: number | undefined = blank?.rowNumber;
    if (rowNumber == null) {
      rowNumber = Array.from({ length: 29 }, (_, index) => index + 1).find((row) => !occupiedRows.has(row));
    }
    if (rowNumber == null) throw new Error('ITEM_CATALOG_FULL');

    const sequence = blank?.sequence ?? Math.max(0, ...catalogItems.map((item) => item.sequence)) + 1;
    let itemId: number;
    if (blank?.id != null) {
      await db.items.update(blank.id, { catalog, description, active: true });
      itemId = blank.id;
    } else {
      itemId = await db.items.add({ catalog, rowNumber: rowNumber!, description, sequence, active: true });
    }

    if (blank) await db.rates.where('itemId').equals(itemId).delete();
    const parties = (await db.parties.toArray()).filter((party) => party.type === catalog);
    for (const party of parties) {
      const existing = await db.partyItems.where('[partyId+itemId]').equals([party.id!, itemId]).first();
      if (existing) await db.partyItems.update(existing.id!, { applicable: true });
      else await db.partyItems.add({ partyId: party.id!, itemId, applicable: true });
    }
    return itemId;
  });
}

// Add a party and give it default applicability for every active item so the
// billing screen is immediately usable. The owner can later restrict items.
export async function addParty(party: Party): Promise<number> {
  return db.transaction('rw', db.parties, db.partyItems, db.items, async () => {
    const id = await db.parties.add({ ...party, createdAt: Date.now() });
    // IndexedDB keys do not support boolean values; filter the indexed table
    // contents in memory instead of querying the boolean field as a key.
    const activeItems = (await db.items.toArray()).filter(
      (item) => item.active && (item.catalog ?? 'resort') === party.type
    );
    await db.partyItems.bulkAdd(
      activeItems.map((it) => ({
        partyId: id,
        itemId: it.id!,
        applicable: true
      }))
    );
    return id;
  });
}

export async function updateParty(party: Party): Promise<void> {
  if (party.id == null) return;
  await db.parties.update(party.id, party);
}

export interface DraftLine {
  itemId: number;
  description: string;
  quantity: number;
  rate: number; // paise
}

export class DuplicateInvoiceError extends Error {
  constructor() {
    super('DUPLICATE_INVOICE_NUMBER');
    this.name = 'DuplicateInvoiceError';
  }
}

export class InvalidInvoiceDataError extends Error {
  constructor() {
    super('INVALID_INVOICE_DATA');
    this.name = 'InvalidInvoiceDataError';
  }
}

// Atomically create an invoice + its line-item snapshots. Duplicate invoice
// numbers are rejected; never overwritten.
export async function createInvoice(params: {
  partyId: number;
  invoiceNumber: string;
  invoiceTime: number;
  lines: DraftLine[];
}): Promise<number> {
  const invoiceNumber = params.invoiceNumber.trim();
  if (
    !invoiceNumber ||
    !Number.isSafeInteger(params.partyId) ||
    params.partyId <= 0 ||
    !Number.isSafeInteger(params.invoiceTime) ||
    !Array.isArray(params.lines) ||
    params.lines.length === 0
  ) {
    throw new InvalidInvoiceDataError();
  }

  const seenItems = new Set<number>();
  for (const line of params.lines) {
    if (
      !Number.isSafeInteger(line.itemId) ||
      line.itemId <= 0 ||
      typeof line.description !== 'string' ||
      !line.description.trim() ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity <= 0 ||
      !Number.isSafeInteger(line.rate) ||
      line.rate < 0 ||
      !Number.isSafeInteger(line.quantity * line.rate) ||
      seenItems.has(line.itemId)
    ) {
      throw new InvalidInvoiceDataError();
    }
    seenItems.add(line.itemId);
  }

  try {
    return await db.transaction('rw', db.invoices, db.invoiceItems, db.items, async () => {
    const existing = await db.invoices
      .where('[partyId+invoiceNumber]')
      .equals([params.partyId, invoiceNumber])
      .first();
    if (existing) throw new DuplicateInvoiceError();

    const itemSeq = await db.items.orderBy('sequence').toArray();
    const seqMap = new Map(itemSeq.map((i) => [i.id, i.sequence]));
    const rowMap = new Map(itemSeq.map((i) => [i.id, i.rowNumber]));

    // Amounts are computed here (quantity x rate) so they are always correct
    // regardless of what the caller passed.
    const pricedLines = params.lines.map((l) => ({
      ...l,
      amount: l.quantity * l.rate
    }));

    const totalQuantity = pricedLines.reduce((s, l) => s + l.quantity, 0);
    const grandTotal = pricedLines.reduce((s, l) => s + l.amount, 0);
    if (!Number.isSafeInteger(totalQuantity) || !Number.isSafeInteger(grandTotal)) {
      throw new InvalidInvoiceDataError();
    }

    const invId = await db.invoices.add({
      invoiceNumber: params.invoiceNumber.trim(),
      partyId: params.partyId,
      invoiceTime: params.invoiceTime,
      totalQuantity,
      grandTotal,
      status: 'confirmed',
      createdAt: Date.now()
    });

    const lineRecords: InvoiceItem[] = pricedLines.map((l) => ({
      invoiceId: invId,
      itemId: l.itemId,
      description: l.description,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount,
      sequence: seqMap.get(l.itemId) ?? 0,
      rowNumber: rowMap.get(l.itemId)
    }));
    await db.invoiceItems.bulkAdd(lineRecords);
    return invId;
    });
  } catch (error) {
    if (error instanceof DuplicateInvoiceError) throw error;
    if (error instanceof Error && error.name === 'ConstraintError') throw new DuplicateInvoiceError();
    throw error;
  }
}

export class InvalidPaymentError extends Error {
  constructor(message = 'INVALID_PAYMENT') {
    super(message);
    this.name = 'InvalidPaymentError';
  }
}

/** Record a partial/full receipt without editing the immutable invoice snapshot. */
export async function recordInvoicePayment(params: {
  invoiceId: number;
  amount: number;
  receivedDate?: string;
  requestId: string;
}): Promise<InvoicePayment> {
  const receivedDate = params.receivedDate ?? currentISTDateKey();
  if (
    !Number.isSafeInteger(params.invoiceId) || params.invoiceId <= 0 ||
    !Number.isSafeInteger(params.amount) || params.amount <= 0 ||
    typeof params.requestId !== 'string' || params.requestId.trim().length < 8 || params.requestId.length > 100 ||
    !isValidDateKey(receivedDate) || receivedDate > currentISTDateKey()
  ) throw new InvalidPaymentError();

  return db.transaction('rw', db.invoices, db.payments, async () => {
    const prior = await db.payments.where('requestId').equals(params.requestId).first();
    if (prior) {
      if (prior.invoiceId !== params.invoiceId || prior.amount !== params.amount || prior.receivedDate !== receivedDate) {
        throw new InvalidPaymentError('PAYMENT_REQUEST_CONFLICT');
      }
      return prior;
    }
    const invoice = await db.invoices.get(params.invoiceId);
    if (!invoice) throw new InvalidPaymentError('INVOICE_NOT_FOUND');
    if (invoice.deletedAt != null) throw new InvalidPaymentError('INVOICE_IN_RECYCLE_BIN');
    if (invoice.status !== 'confirmed') throw new InvalidPaymentError('CANCELLED_INVOICE');
    const existing = (await db.payments.where('invoiceId').equals(invoice.id!).toArray()).filter((payment) => payment.reversedAt == null);
    const totalPaid = existing.reduce((sum, payment) => sum + payment.amount, 0);
    if (params.amount > invoice.grandTotal - totalPaid) throw new InvalidPaymentError('PAYMENT_EXCEEDS_BALANCE');
    const payment: InvoicePayment = {
      invoiceId: invoice.id!,
      requestId: params.requestId,
      amount: params.amount,
      receivedDate,
      createdAt: Date.now()
    };
    payment.id = await db.payments.add(payment);
    return payment;
  });
}

/** Checklist action: checking records the remaining balance as received today; unchecking reverses only entries created by this checklist. */
export async function setInvoicePaymentChecklist(invoiceId: number, checked: boolean): Promise<void> {
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || typeof checked !== 'boolean') {
    throw new InvalidPaymentError();
  }
  await db.transaction('rw', db.invoices, db.payments, async () => {
    const invoice = await db.invoices.get(invoiceId);
    if (!invoice) throw new InvalidPaymentError('INVOICE_NOT_FOUND');
    if (invoice.deletedAt != null) throw new InvalidPaymentError('INVOICE_IN_RECYCLE_BIN');
    if (invoice.status !== 'confirmed') throw new InvalidPaymentError('CANCELLED_INVOICE');
    const payments = await db.payments.where('invoiceId').equals(invoiceId).toArray();
    if (!checked) {
      const activeChecklistPayments = payments.filter((payment) => payment.checklistEntry && payment.reversedAt == null && payment.id != null);
      for (const payment of activeChecklistPayments) await db.payments.update(payment.id!, { reversedAt: Date.now() });
      return;
    }
    const paid = payments.filter((payment) => payment.reversedAt == null).reduce((sum, payment) => sum + payment.amount, 0);
    const remaining = invoice.grandTotal - paid;
    if (remaining < 0) throw new InvalidPaymentError('PAYMENT_EXCEEDS_BALANCE');
    if (remaining === 0) return; // Repeated check is idempotent; do not duplicate receipt records.
    const requestId = globalThis.crypto?.randomUUID?.() ?? `check-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await db.payments.add({
      invoiceId,
      requestId,
      amount: remaining,
      receivedDate: currentISTDateKey(),
      createdAt: Date.now(),
      checklistEntry: true
    });
  });
}

export async function getInvoicePaymentSummary(invoiceId: number): Promise<{
  paid: number; balance: number; status: 'unpaid' | 'partial' | 'paid'; payments: InvoicePayment[];
}> {
  const invoice = await db.invoices.get(invoiceId);
  if (!invoice) throw new Error('INVOICE_NOT_FOUND');
  const payments = (await db.payments.where('invoiceId').equals(invoiceId).sortBy('receivedDate')).filter((payment) => payment.reversedAt == null);
  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  return { paid, balance: Math.max(0, invoice.grandTotal - paid), status: paid >= invoice.grandTotal ? 'paid' : paid === 0 ? 'unpaid' : 'partial', payments };
}

export class InvalidDeletePinError extends Error {
  constructor() {
    super('INVALID_DELETE_PIN');
    this.name = 'InvalidDeletePinError';
  }
}

async function requireValidOwnerPin(pin: string): Promise<void> {
  const settings = await db.settings.get('settings');
  if (!settings || !(await verifyPin(pin, settings.pinHash))) throw new InvalidDeletePinError();
}

/** Soft-delete into the recycle bin. Invoice lines and payments are retained. */
export async function deleteInvoiceWithPin(invoiceId: number, pin: string): Promise<void> {
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new Error('INVALID_INVOICE_ID');
  await requireValidOwnerPin(pin);
  await db.transaction('rw', db.invoices, async () => {
    const invoice = await db.invoices.get(invoiceId);
    if (!invoice) throw new Error('INVOICE_NOT_FOUND');
    if (invoice.deletedAt != null) return;
    await db.invoices.update(invoiceId, { deletedAt: Date.now() });
  });
}

/** Restore a soft-deleted invoice without changing its snapshots or receipts. */
export async function restoreInvoiceWithPin(invoiceId: number, pin: string): Promise<void> {
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new Error('INVALID_INVOICE_ID');
  await requireValidOwnerPin(pin);
  await db.transaction('rw', db.invoices, async () => {
    const invoice = await db.invoices.get(invoiceId);
    if (!invoice) throw new Error('INVOICE_NOT_FOUND');
    if (invoice.deletedAt == null) throw new Error('INVOICE_NOT_IN_RECYCLE_BIN');
    const { deletedAt: _deletedAt, ...restored } = invoice;
    await db.invoices.put(restored);
  });
}

/** Permanently remove an invoice only after it is already in the recycle bin. */
export async function permanentlyDeleteInvoiceWithPin(invoiceId: number, pin: string): Promise<void> {
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new Error('INVALID_INVOICE_ID');
  await requireValidOwnerPin(pin);
  await db.transaction('rw', db.invoices, db.invoiceItems, db.payments, async () => {
    const invoice = await db.invoices.get(invoiceId);
    if (!invoice) throw new Error('INVOICE_NOT_FOUND');
    if (invoice.deletedAt == null) throw new Error('INVOICE_NOT_IN_RECYCLE_BIN');
    await db.invoiceItems.where('invoiceId').equals(invoiceId).delete();
    await db.payments.where('invoiceId').equals(invoiceId).delete();
    await db.invoices.delete(invoiceId);
  });
}

export class InvalidInvoiceNumberPinError extends Error {
  constructor() {
    super('INVALID_INVOICE_NUMBER_PIN');
    this.name = 'InvalidInvoiceNumberPinError';
  }
}

export class InvalidInvoiceNumberError extends Error {
  constructor() {
    super('INVALID_INVOICE_NUMBER');
    this.name = 'InvalidInvoiceNumberError';
  }
}

/** Change only the invoice number after owner PIN verification. */
export async function updateInvoiceNumberWithPin(invoiceId: number, rawNumber: string, pin: string): Promise<void> {
  const invoiceNumber = rawNumber.trim();
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || !invoiceNumber) throw new InvalidInvoiceNumberError();
  const settings = await db.settings.get('settings');
  if (!settings || !(await verifyPin(pin, settings.pinHash))) throw new InvalidInvoiceNumberPinError();

  try {
    await db.transaction('rw', db.invoices, async () => {
      const invoice = await db.invoices.get(invoiceId);
      if (!invoice) throw new Error('INVOICE_NOT_FOUND');
      const duplicate = await db.invoices.where('[partyId+invoiceNumber]').equals([invoice.partyId, invoiceNumber]).first();
      if (duplicate && duplicate.id !== invoiceId) throw new DuplicateInvoiceError();
      await db.invoices.update(invoiceId, { invoiceNumber });
    });
  } catch (error) {
    if (error instanceof DuplicateInvoiceError) throw error;
    if (error instanceof Error && error.name === 'ConstraintError') throw new DuplicateInvoiceError();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Backup / restore / export
// ---------------------------------------------------------------------------

export interface BackupData {
  version: number;
  exportedAt: number;
  business: unknown[];
  parties: unknown[];
  items: unknown[];
  partyItems: unknown[];
  rates: unknown[];
  invoices: unknown[];
  invoiceItems: unknown[];
  templates: unknown[];
  settings: unknown[];
  monthlyBills?: unknown[];
  monthlyBillItems?: unknown[];
  payments?: unknown[];
}

export class InvalidBackupError extends Error {
  constructor() {
    super('INVALID_BACKUP');
    this.name = 'InvalidBackupError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeId(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

/** Validate backup structure and cross-table references before any data is cleared. */
export function validateBackupData(value: unknown): value is BackupData {
  if (!isObject(value) || ![1, 2, 3].includes(Number(value.version)) || !Number.isFinite(value.exportedAt)) return false;
  const arrayKeys = [
    'business', 'parties', 'items', 'partyItems', 'rates',
    'invoices', 'invoiceItems', 'templates', 'settings'
  ] as const;
  if (!arrayKeys.every((key) => Array.isArray(value[key]))) return false;
  if (Number(value.version) >= 2 && (!Array.isArray(value.monthlyBills) || !Array.isArray(value.monthlyBillItems))) return false;
  if (Number(value.version) >= 3 && !Array.isArray(value.payments)) return false;

  const business = value.business as unknown[];
  const parties = value.parties as unknown[];
  const items = value.items as unknown[];
  const partyItems = value.partyItems as unknown[];
  const rates = value.rates as unknown[];
  const invoices = value.invoices as unknown[];
  const invoiceItems = value.invoiceItems as unknown[];
  const templates = value.templates as unknown[];
  const settings = value.settings as unknown[];

  if (business.length !== 1 || settings.length !== 1 || templates.length !== 1 || items.length < 29) return false;
  const biz = business[0];
  const setting = settings[0];
  if (!isObject(biz) || biz.id !== 'business' || typeof biz.name !== 'string' || typeof biz.proprietor !== 'string') return false;
  if (!isObject(setting) || setting.id !== 'settings' || typeof setting.pinHash !== 'string' || typeof setting.defaultPinWarning !== 'boolean') return false;

  const partyIds = new Set<number>();
  for (const p of parties) {
    if (!isObject(p) || !isSafeId(p.id) || !['resort', 'client'].includes(String(p.type)) || typeof p.name !== 'string' || !['active', 'inactive'].includes(String(p.status))) return false;
    if (partyIds.has(p.id)) return false;
    partyIds.add(p.id);
  }
  const itemIds = new Set<number>();
  const rowNumbers = new Set<string>();
  for (const i of items) {
    if (!isObject(i) || !isSafeId(i.id) || !Number.isSafeInteger(i.rowNumber) || Number(i.rowNumber) < 1 || Number(i.rowNumber) > 29 || typeof i.description !== 'string' || !Number.isSafeInteger(i.sequence) || typeof i.active !== 'boolean' || (i.catalog !== undefined && !['resort', 'client'].includes(String(i.catalog)))) return false;
    const rowKey = `${i.catalog === 'client' ? 'client' : 'resort'}:${i.rowNumber}`;
    if (itemIds.has(i.id) || rowNumbers.has(rowKey)) return false;
    itemIds.add(i.id);
    rowNumbers.add(rowKey);
  }
  const partyItemKeys = new Set<string>();
  for (const pi of partyItems) {
    if (!isObject(pi) || !isSafeId(pi.partyId) || !isSafeId(pi.itemId) || !partyIds.has(pi.partyId) || !itemIds.has(pi.itemId) || typeof pi.applicable !== 'boolean') return false;
    const key = `${pi.partyId}:${pi.itemId}`;
    if (partyItemKeys.has(key)) return false;
    partyItemKeys.add(key);
  }
  const rateKeys = new Set<string>();
  for (const rate of rates) {
    if (!isObject(rate) || !isSafeId(rate.partyId) || !isSafeId(rate.itemId) || !partyIds.has(rate.partyId) || !itemIds.has(rate.itemId) || !Number.isSafeInteger(rate.rate) || Number(rate.rate) < 0 || !['active', 'inactive'].includes(String(rate.status))) return false;
    const key = `${rate.partyId}:${rate.itemId}`;
    if (rateKeys.has(key)) return false;
    rateKeys.add(key);
  }
  const invoiceIds = new Set<number>();
  const invoiceNumbers = new Set<string>();
  for (const inv of invoices) {
    if (!isObject(inv) || !isSafeId(inv.id) || typeof inv.invoiceNumber !== 'string' || !inv.invoiceNumber.trim() || !isSafeId(inv.partyId) || !partyIds.has(inv.partyId) || !Number.isSafeInteger(inv.invoiceTime) || !Number.isSafeInteger(inv.totalQuantity) || Number(inv.totalQuantity) < 0 || !Number.isSafeInteger(inv.grandTotal) || Number(inv.grandTotal) < 0 || (inv.deletedAt !== undefined && !Number.isSafeInteger(inv.deletedAt)) || !['confirmed', 'cancelled'].includes(String(inv.status))) return false;
    const partyInvoiceKey = `${inv.partyId}:${inv.invoiceNumber}`;
    if (invoiceIds.has(inv.id) || invoiceNumbers.has(partyInvoiceKey)) return false;
    invoiceIds.add(inv.id);
    invoiceNumbers.add(partyInvoiceKey);
  }
  const lineIds = new Set<number>();
  const lineTotals = new Map<number, { quantity: number; amount: number; items: Set<number> }>();
  for (const line of invoiceItems) {
    if (
      !isObject(line) ||
      !isSafeId(line.id) ||
      !isSafeId(line.invoiceId) ||
      !isSafeId(line.itemId) ||
      !invoiceIds.has(line.invoiceId) ||
      !itemIds.has(line.itemId) ||
      typeof line.description !== 'string' ||
      !Number.isSafeInteger(line.quantity) || Number(line.quantity) <= 0 ||
      !Number.isSafeInteger(line.rate) || Number(line.rate) < 0 ||
      !Number.isSafeInteger(line.amount) ||
      Number(line.amount) !== Number(line.quantity) * Number(line.rate) ||
      !Number.isSafeInteger(line.sequence) ||
      (line.rowNumber !== undefined && (!Number.isSafeInteger(line.rowNumber) || Number(line.rowNumber) < 1 || Number(line.rowNumber) > 29))
    ) return false;
    if (lineIds.has(line.id)) return false;
    lineIds.add(line.id);
    const aggregate = lineTotals.get(line.invoiceId) ?? { quantity: 0, amount: 0, items: new Set<number>() };
    if (aggregate.items.has(line.itemId)) return false;
    aggregate.items.add(line.itemId);
    aggregate.quantity += Number(line.quantity);
    aggregate.amount += Number(line.amount);
    lineTotals.set(line.invoiceId, aggregate);
  }
  for (const inv of invoices as Record<string, unknown>[]) {
    const aggregate = lineTotals.get(inv.id as number);
    if (!aggregate || aggregate.quantity !== inv.totalQuantity || aggregate.amount !== inv.grandTotal) return false;
  }

  const payments = Array.isArray(value.payments) ? value.payments : [];
  const paymentIds = new Set<number>();
  const requestIds = new Set<string>();
  const paidByInvoice = new Map<number, number>();
  for (const payment of payments) {
    if (!isObject(payment) || !isSafeId(payment.id) || !isSafeId(payment.invoiceId) || !invoiceIds.has(payment.invoiceId) || typeof payment.requestId !== 'string' || payment.requestId.length < 8 || payment.requestId.length > 100 || !Number.isSafeInteger(payment.amount) || Number(payment.amount) <= 0 || typeof payment.receivedDate !== 'string' || !isValidDateKey(payment.receivedDate) || payment.receivedDate > currentISTDateKey() || !Number.isSafeInteger(payment.createdAt) || (payment.checklistEntry !== undefined && typeof payment.checklistEntry !== 'boolean') || (payment.reversedAt !== undefined && !Number.isSafeInteger(payment.reversedAt)) || paymentIds.has(payment.id) || requestIds.has(payment.requestId)) return false;
    const invoice = invoices.find((entry) => isObject(entry) && entry.id === payment.invoiceId);
    if (!isObject(invoice)) return false;
    paymentIds.add(payment.id);
    requestIds.add(payment.requestId);
    if (invoice.status === 'confirmed' && payment.reversedAt === undefined) {
      const paid = (paidByInvoice.get(payment.invoiceId) ?? 0) + Number(payment.amount);
      if (paid > Number(invoice.grandTotal)) return false;
      paidByInvoice.set(payment.invoiceId, paid);
    }
  }

  const template = templates[0];
  if (
    !isObject(template) ||
    template.id !== 'default' ||
    typeof template.name !== 'string' ||
    !Number.isFinite(template.width) || Number(template.width) <= 0 ||
    !Number.isFinite(template.height) || Number(template.height) <= 0 ||
    !Array.isArray(template.fields)
  ) return false;
  for (const field of template.fields) {
    if (
      !isObject(field) ||
      typeof field.key !== 'string' ||
      !Number.isFinite(field.x) || Number(field.x) < 0 || Number(field.x) > 1 ||
      !Number.isFinite(field.y) || Number(field.y) < 0 || Number(field.y) > 1 ||
      !Number.isFinite(field.size) || Number(field.size) <= 0 ||
      !['left', 'center', 'right'].includes(String(field.align))
    ) return false;
  }
  if (template.itemsBox !== undefined) {
    const box = template.itemsBox;
    if (
      !isObject(box) ||
      !Number.isFinite(box.x) || Number(box.x) < 0 || Number(box.x) > 1 ||
      !Number.isFinite(box.y) || Number(box.y) < 0 || Number(box.y) > 1 ||
      !Number.isFinite(box.w) || Number(box.w) <= 0 || Number(box.w) > 1 ||
      !Number.isFinite(box.rowH) || Number(box.rowH) <= 0 || Number(box.rowH) > 1 ||
      !Number.isFinite(box.fontSize) || Number(box.fontSize) <= 0 ||
      (box.useMemoRows !== undefined && typeof box.useMemoRows !== 'boolean')
    ) return false;
  }
  if (
    template.imageData !== undefined &&
    (typeof template.imageData !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(template.imageData))
  ) return false;

  const monthlyBills = Array.isArray(value.monthlyBills) ? value.monthlyBills : [];
  const monthlyBillItems = Array.isArray(value.monthlyBillItems) ? value.monthlyBillItems : [];
  const billIds = new Set<number>();
  for (const bill of monthlyBills) {
    if (!isObject(bill) || !isSafeId(bill.id) || !isSafeId(bill.partyId) || !partyIds.has(bill.partyId) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(bill.month)) || !Number.isSafeInteger(bill.createdAt) || !Number.isSafeInteger(bill.totalAmount) || Number(bill.totalAmount) < 0) return false;
    const owner = parties.find((p) => isObject(p) && p.id === bill.partyId);
    if (!isObject(owner) || owner.type !== 'resort' || billIds.has(bill.id)) return false;
    billIds.add(bill.id);
  }
  const monthlyTotals = new Map<number, number>();
  const monthlyLineIds = new Set<number>();
  for (const line of monthlyBillItems) {
    if (!isObject(line) || !isSafeId(line.id) || !isSafeId(line.billId) || !billIds.has(line.billId) || !isSafeId(line.itemId) || !itemIds.has(line.itemId) || (line.rowNumber !== undefined && (!Number.isSafeInteger(line.rowNumber) || Number(line.rowNumber) < 1 || Number(line.rowNumber) > 29)) || typeof line.description !== 'string' || !Number.isSafeInteger(line.sequence) || !Array.isArray(line.dailyQuantities) || line.dailyQuantities.length !== 31 || !line.dailyQuantities.every((qty) => Number.isSafeInteger(qty) && Number(qty) >= 0) || !Number.isSafeInteger(line.totalQuantity) || Number(line.totalQuantity) !== line.dailyQuantities.reduce((sum, qty) => sum + Number(qty), 0) || !Number.isSafeInteger(line.rate) || Number(line.rate) < 0 || !Number.isSafeInteger(line.amount) || Number(line.amount) !== Number(line.totalQuantity) * Number(line.rate) || monthlyLineIds.has(line.id)) return false;
    monthlyLineIds.add(line.id);
    monthlyTotals.set(line.billId, (monthlyTotals.get(line.billId) ?? 0) + Number(line.amount));
  }
  for (const bill of monthlyBills as Record<string, unknown>[]) {
    if ((monthlyTotals.get(bill.id as number) ?? 0) !== bill.totalAmount) return false;
  }

  return true;
}

export async function exportBackup(): Promise<BackupData> {
  const [business, parties, items, partyItems, rates, invoices, invoiceItems, templates, settings, monthlyBills, monthlyBillItems, payments] =
    await Promise.all([
      db.business.toArray(),
      db.parties.toArray(),
      db.items.toArray(),
      db.partyItems.toArray(),
      db.rates.toArray(),
      db.invoices.toArray(),
      db.invoiceItems.toArray(),
      db.templates.toArray(),
      db.settings.toArray(),
      db.monthlyBills.toArray(),
      db.monthlyBillItems.toArray(),
      db.payments.toArray()
    ]);
  return {
    version: 3,
    exportedAt: Date.now(),
    business,
    parties,
    items,
    partyItems,
    rates,
    invoices,
    invoiceItems,
    templates,
    settings,
    monthlyBills,
    monthlyBillItems,
    payments
  };
}

// Restore replaces all data. The caller must confirm first; validation is
// repeated here so non-UI callers cannot clear the database with malformed data.
export async function restoreBackup(data: BackupData): Promise<void> {
  if (!validateBackupData(data)) throw new InvalidBackupError();

  await db.transaction(
    'rw',
    [
      db.business,
      db.parties,
      db.items,
      db.partyItems,
      db.rates,
      db.invoices,
      db.invoiceItems,
      db.templates,
      db.settings,
      db.monthlyBills,
      db.monthlyBillItems,
      db.payments
    ],
    async () => {
      await Promise.all([
        db.business.clear(),
        db.parties.clear(),
        db.items.clear(),
        db.partyItems.clear(),
        db.rates.clear(),
        db.invoices.clear(),
        db.invoiceItems.clear(),
        db.templates.clear(),
        db.settings.clear(),
        db.monthlyBills.clear(),
        db.monthlyBillItems.clear(),
        db.payments.clear()
      ]);
      await db.business.bulkPut(data.business as any);
      await db.parties.bulkPut(data.parties as any);
      await db.items.bulkPut(data.items as any);
      await db.partyItems.bulkPut(data.partyItems as any);
      await db.rates.bulkPut(data.rates as any);
      await db.invoices.bulkPut(data.invoices as any);
      await db.invoiceItems.bulkPut(data.invoiceItems as any);
      await db.templates.bulkPut(data.templates as any);
      await db.settings.bulkPut(data.settings as any);
      if (data.monthlyBills?.length) await db.monthlyBills.bulkPut(data.monthlyBills as any);
      if (data.monthlyBillItems?.length) await db.monthlyBillItems.bulkPut(data.monthlyBillItems as any);
      if (data.payments?.length) await db.payments.bulkPut(data.payments as any);
    }
  );
}
