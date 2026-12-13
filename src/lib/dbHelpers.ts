import { db } from '../db/database';
import type { BillingRow, InvoiceItem, Party, PartyType } from '../db/types';

// Returns active items with the party's applicability and rate configuration.
// Missing party-item configuration defaults to applicable for legacy records.
export async function getPartyRateRows(partyId: number): Promise<BillingRow[]> {
  const allItems = await db.items.orderBy('sequence').toArray();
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

// Add a party and give it default applicability for every active item so the
// billing screen is immediately usable. The owner can later restrict items.
export async function addParty(party: Party): Promise<number> {
  return db.transaction('rw', db.parties, db.partyItems, db.items, async () => {
    const id = await db.parties.add({ ...party, createdAt: Date.now() });
    // IndexedDB keys do not support boolean values; filter the indexed table
    // contents in memory instead of querying the boolean field as a key.
    const activeItems = (await db.items.toArray()).filter((item) => item.active);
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

  return db.transaction('rw', db.invoices, db.invoiceItems, db.items, async () => {
    const existing = await db.invoices
      .where('invoiceNumber')
      .equals(params.invoiceNumber.trim())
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
  if (!isObject(value) || value.version !== 1 || !Number.isFinite(value.exportedAt)) return false;
  const arrayKeys = [
    'business', 'parties', 'items', 'partyItems', 'rates',
    'invoices', 'invoiceItems', 'templates', 'settings'
  ] as const;
  if (!arrayKeys.every((key) => Array.isArray(value[key]))) return false;

  const business = value.business as unknown[];
  const parties = value.parties as unknown[];
  const items = value.items as unknown[];
  const partyItems = value.partyItems as unknown[];
  const rates = value.rates as unknown[];
  const invoices = value.invoices as unknown[];
  const invoiceItems = value.invoiceItems as unknown[];
  const templates = value.templates as unknown[];
  const settings = value.settings as unknown[];

  if (business.length !== 1 || settings.length !== 1 || templates.length !== 1 || items.length !== 29) return false;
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
  const rowNumbers = new Set<number>();
  for (const i of items) {
    if (!isObject(i) || !isSafeId(i.id) || !Number.isSafeInteger(i.rowNumber) || Number(i.rowNumber) < 1 || Number(i.rowNumber) > 29 || typeof i.description !== 'string' || !Number.isSafeInteger(i.sequence) || typeof i.active !== 'boolean') return false;
    if (itemIds.has(i.id) || rowNumbers.has(Number(i.rowNumber))) return false;
    itemIds.add(i.id);
    rowNumbers.add(Number(i.rowNumber));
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
    if (!isObject(inv) || !isSafeId(inv.id) || typeof inv.invoiceNumber !== 'string' || !inv.invoiceNumber.trim() || !isSafeId(inv.partyId) || !partyIds.has(inv.partyId) || !Number.isSafeInteger(inv.invoiceTime) || !Number.isSafeInteger(inv.totalQuantity) || Number(inv.totalQuantity) < 0 || !Number.isSafeInteger(inv.grandTotal) || Number(inv.grandTotal) < 0 || !['confirmed', 'cancelled'].includes(String(inv.status))) return false;
    if (invoiceIds.has(inv.id) || invoiceNumbers.has(inv.invoiceNumber)) return false;
    invoiceIds.add(inv.id);
    invoiceNumbers.add(inv.invoiceNumber);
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

  return true;
}

export async function exportBackup(): Promise<BackupData> {
  const [business, parties, items, partyItems, rates, invoices, invoiceItems, templates, settings] =
    await Promise.all([
      db.business.toArray(),
      db.parties.toArray(),
      db.items.toArray(),
      db.partyItems.toArray(),
      db.rates.toArray(),
      db.invoices.toArray(),
      db.invoiceItems.toArray(),
      db.templates.toArray(),
      db.settings.toArray()
    ]);
  return {
    version: 1,
    exportedAt: Date.now(),
    business,
    parties,
    items,
    partyItems,
    rates,
    invoices,
    invoiceItems,
    templates,
    settings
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
      db.settings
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
        db.settings.clear()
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
    }
  );
}
