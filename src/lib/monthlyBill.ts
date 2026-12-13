import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { db } from '../db/database';
import type { MonthlyBill, MonthlyBillItem } from '../db/types';
import { formatINRPlain } from './money';

const IST_OFFSET_MS = 330 * 60 * 1000;
const TEMPLATE_URL = `${import.meta.env.BASE_URL}monthly-bill.pdf`;

function istDateParts(time: number) {
  const date = new Date(time + IST_OFFSET_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function currentISTMonth(): string {
  const { year, month } = istDateParts(Date.now());
  return `${year}-${String(month).padStart(2, '0')}`;
}

export async function createMonthlyBill(partyId: number, month: string): Promise<number> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('INVALID_MONTH');
  const party = await db.parties.get(partyId);
  if (!party || party.type !== 'resort') throw new Error('RESORT_NOT_FOUND');
  const [year, monthNumber] = month.split('-').map(Number);
  const from = Date.UTC(year, monthNumber - 1, 1) - IST_OFFSET_MS;
  const until = Date.UTC(year, monthNumber, 1) - IST_OFFSET_MS;
  const invoices = (await db.invoices.where('partyId').equals(partyId).toArray()).filter(
    (invoice) => invoice.status === 'confirmed' && invoice.invoiceTime >= from && invoice.invoiceTime < until
  );
  if (!invoices.length) throw new Error('NO_CONFIRMED_INVOICES');

  const dailyByItem = new Map<number, { description: string; sequence: number; quantities: number[]; rates: number[] }>();
  for (const invoice of invoices) {
    const day = istDateParts(invoice.invoiceTime).day;
    const lines = await db.invoiceItems.where('invoiceId').equals(invoice.id!).toArray();
    for (const line of lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) continue;
      let row = dailyByItem.get(line.itemId);
      if (!row) {
        row = { description: line.description, sequence: line.sequence, quantities: Array(31).fill(0), rates: [] };
        dailyByItem.set(line.itemId, row);
      }
      row.quantities[day - 1] += line.quantity;
      row.rates.push(line.rate);
      row.sequence = Math.min(row.sequence, line.sequence);
    }
  }

  const items = await db.items.toArray();
  const itemById = new Map(items.map((item) => [item.id!, item]));
  const configuredRates = await db.rates.where('partyId').equals(partyId).toArray();
  const rateByItem = new Map(configuredRates.filter((rate) => rate.status === 'active').map((rate) => [rate.itemId, rate.rate]));
  const entries = [...dailyByItem.entries()].map(([itemId, data]) => {
    const totalQuantity = data.quantities.reduce((sum, quantity) => sum + quantity, 0);
    const rate = rateByItem.get(itemId) ?? data.rates[0] ?? 0;
    return {
      itemId,
      rowNumber: itemById.get(itemId)?.rowNumber,
      description: itemById.get(itemId)?.description || data.description,
      sequence: itemById.get(itemId)?.sequence ?? data.sequence,
      dailyQuantities: data.quantities,
      totalQuantity,
      rate,
      amount: totalQuantity * rate
    } satisfies Omit<MonthlyBillItem, 'id' | 'billId'>;
  }).sort((a, b) => a.sequence - b.sequence);

  const totalAmount = entries.reduce((sum, line) => sum + line.amount, 0);
  if (!Number.isSafeInteger(totalAmount) || entries.some((line) =>
    !Number.isSafeInteger(line.totalQuantity) || !Number.isSafeInteger(line.amount) ||
    line.dailyQuantities.some((quantity) => !Number.isSafeInteger(quantity))
  )) throw new Error('MONTHLY_TOTAL_OUT_OF_RANGE');
  return db.transaction('rw', db.monthlyBills, db.monthlyBillItems, async () => {
    const billId = await db.monthlyBills.add({ partyId, month, createdAt: Date.now(), totalAmount });
    await db.monthlyBillItems.bulkAdd(entries.map((entry) => ({ ...entry, billId })));
    return billId;
  });
}

export async function monthlyBillPdfBlob(billId: number): Promise<Blob> {
  const [bill, items, party, business] = await Promise.all([
    db.monthlyBills.get(billId),
    db.monthlyBillItems.where('billId').equals(billId).toArray(),
    (async () => {
      const b = await db.monthlyBills.get(billId);
      return b ? db.parties.get(b.partyId) : undefined;
    })(),
    db.business.get('business')
  ]);
  if (!bill || !party) throw new Error('MONTHLY_BILL_NOT_FOUND');

  const response = await fetch(TEMPLATE_URL);
  if (!response.ok) throw new Error('MONTHLY_TEMPLATE_UNAVAILABLE');
  const pdf = await PDFDocument.load(await response.arrayBuffer());
  const page = pdf.getPages()[0];
  if (!page) throw new Error('MONTHLY_TEMPLATE_HAS_NO_PAGE');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const xScale = width / 842;
  const yScale = height / 595;
  const write = (text: string, x: number, top: number, size = 7, useBold = false, align: 'left' | 'center' | 'right' = 'left') => {
    const face = useBold ? bold : font;
    const scaledSize = size * xScale;
    const textWidth = face.widthOfTextAtSize(text, scaledSize);
    const px = x * xScale - (align === 'center' ? textWidth / 2 : align === 'right' ? textWidth : 0);
    page.drawText(text, { x: px, y: height - top * yScale - scaledSize * 0.82, size: scaledSize, font: face, color: rgb(0.08, 0.12, 0.19), maxWidth: 800 * xScale });
  };

  const [year, month] = bill.month.split('-').map(Number);
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  write(party.name, 52, 89, 8);
  write(monthLabel, 505, 89, 8, true, 'left');
  write(new Date(bill.createdAt).toLocaleDateString('en-IN'), 750, 89, 8);

  const rowTop = 110;
  const rowHeight = 11.32;
  const dayStartX = 198;
  const dayWidth = 15.65;
  const totalX = 696;
  const rateX = 735;
  const amountX = 781;
  const linesByRow = [...items]
    .sort((a, b) => (a.rowNumber ?? a.sequence) - (b.rowNumber ?? b.sequence))
    .slice(0, 29);
  linesByRow.forEach((line, index) => {
    const rowNumber = line.rowNumber ?? index + 1;
    const y = rowTop + (rowNumber - 1) * rowHeight + rowHeight * 0.75;
    // Blank rows on the source form are available for custom resort items.
    if (rowNumber >= 24) write(line.description.slice(0, 24), 59, y, 6.7);
    line.dailyQuantities.forEach((quantity, day) => {
      if (quantity) write(String(quantity), dayStartX + day * dayWidth + dayWidth / 2, y, 6.3, false, 'center');
    });
    if (line.totalQuantity) write(String(line.totalQuantity), totalX, y, 6.5, true, 'center');
    if (line.rate) write(formatINRPlain(line.rate), rateX, y, 6.1, false, 'center');
    if (line.amount) write(formatINRPlain(line.amount), amountX, y, 6.1, false, 'center');
  });

  const totalsTop = 456;
  const totalQty = items.reduce((sum, item) => sum + item.totalQuantity, 0);
  write(String(totalQty), totalX, totalsTop, 7, true, 'center');
  write(formatINRPlain(bill.totalAmount), amountX, totalsTop, 7, true, 'center');
  // The template already prints "RUPEES" and "ONLY" around its blank line.
  write(formatINRPlain(bill.totalAmount), 292, 570, 8, true, 'center');
  if (business?.name && business.name !== 'Shree Laundry') write(business.name, 735, 570, 7, true, 'center');

  const bytes = await pdf.save();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: 'application/pdf' });
}

export async function deleteMonthlyBill(billId: number): Promise<void> {
  if (!Number.isSafeInteger(billId) || billId <= 0) throw new Error('INVALID_MONTHLY_BILL_ID');
  await db.transaction('rw', db.monthlyBills, db.monthlyBillItems, async () => {
    await db.monthlyBillItems.where('billId').equals(billId).delete();
    await db.monthlyBills.delete(billId);
  });
}

export async function getMonthlyBill(billId: number): Promise<{ bill: MonthlyBill; items: MonthlyBillItem[] } | null> {
  const bill = await db.monthlyBills.get(billId);
  if (!bill) return null;
  const items = await db.monthlyBillItems.where('billId').equals(billId).toArray();
  return { bill, items: items.sort((a, b) => a.sequence - b.sequence) };
}
