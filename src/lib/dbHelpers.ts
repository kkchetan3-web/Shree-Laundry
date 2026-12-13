import { db } from '../db/database';
import type { BillingRow, InvoiceItem, Party, PartyType } from '../db/types';

// Returns the active laundry items applicable to a party, with that party's
// rate for each item. Items with no rate have rate = null.
export async function getBillingRows(partyId: number): Promise<BillingRow[]> {
  const allItems = await db.items.orderBy('sequence').toArray();
  const partyItems = await db.partyItems.where('partyId').equals(partyId).toArray();
  const paMap = new Map(partyItems.map((p) => [p.itemId, p]));
  const rates = await db.rates.where('partyId').equals(partyId).toArray();
  const rateMap = new Map(rates.map((r) => [r.itemId, r]));

  const rows: BillingRow[] = [];
  for (const item of allItems) {
    if (!item.active) continue; // globally deactivated items are hidden
    const pa = paMap.get(item.id!);
    const applicable = pa ? pa.applicable : true; // default: all items apply
    if (!applicable) continue;
    const rate = rateMap.get(item.id!);
    rows.push({
      item,
      applicable,
      rate: rate && rate.status === 'active' ? rate.rate : null,
      rateStatus: rate ? rate.status : null
    });
  }
  return rows;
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

// Atomically create an invoice + its line-item snapshots. Duplicate invoice
// numbers are rejected; never overwritten.
export async function createInvoice(params: {
  partyId: number;
  invoiceNumber: string;
  invoiceTime: number;
  lines: DraftLine[];
}): Promise<number> {
  return db.transaction('rw', db.invoices, db.invoiceItems, db.items, async () => {
    const existing = await db.invoices
      .where('invoiceNumber')
      .equals(params.invoiceNumber.trim())
      .first();
    if (existing) throw new DuplicateInvoiceError();

    const itemSeq = await db.items.orderBy('sequence').toArray();
    const seqMap = new Map(itemSeq.map((i) => [i.id, i.sequence]));

    // Amounts are computed here (quantity x rate) so they are always correct
    // regardless of what the caller passed.
    const pricedLines = params.lines.map((l) => ({
      ...l,
      amount: l.quantity * l.rate
    }));

    const totalQuantity = pricedLines.reduce((s, l) => s + l.quantity, 0);
    const grandTotal = pricedLines.reduce((s, l) => s + l.amount, 0);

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
      sequence: seqMap.get(l.itemId) ?? 0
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
  business: unknown;
  parties: unknown[];
  items: unknown[];
  partyItems: unknown[];
  rates: unknown[];
  invoices: unknown[];
  invoiceItems: unknown[];
  templates: unknown[];
  settings: unknown;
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

// Restore replaces all data. Caller must confirm first.
export async function restoreBackup(data: BackupData): Promise<void> {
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
