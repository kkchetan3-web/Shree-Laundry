import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { db } from '../db/database';
import type { MonthlyBill, MonthlyBillItem } from '../db/types';
import { formatINRPlain } from './money';

const IST_OFFSET_MS = 330 * 60 * 1000;
const TEMPLATE_URL = `${import.meta.env.BASE_URL}monthly-bill.pdf`;
const REFERENCE_PAGE = { width: 841.92, height: 594.96 } as const;

// Cell centers measured from the supplied monthly PDF's vector grid.
export const MONTHLY_DAY_COLUMN_CENTERS = [
  199.125, 214.5, 230.25, 246, 261.75, 277.5, 292.875, 308.25, 324, 339.75,
  355.5, 370.875, 386.25, 402, 417.75, 433.5, 448.875, 464.25, 480, 495.75,
  511.5, 527.25, 542.625, 558, 573.75, 589.5, 605.25, 620.625, 636, 651.75,
  667.5
] as const;

export const MONTHLY_ITEM_ROW_CENTERS = [
  114.375, 126.375, 138, 149.625, 161.625, 173.25, 184.875, 196.875, 208.5,
  220.125, 232.125, 243.75, 255.375, 267.375, 279, 290.625, 302.625, 314.25,
  325.875, 337.875, 349.5, 361.125, 373.125, 384.75, 396.375, 408.375, 420,
  431.625, 443.625
] as const;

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
  const scaleX = width / REFERENCE_PAGE.width;
  const scaleY = height / REFERENCE_PAGE.height;
  const drawInCell = (
    text: string,
    left: number,
    right: number,
    centerY: number,
    baseSize: number,
    useBold = false,
    align: 'left' | 'center' | 'right' = 'center'
  ) => {
    const face = useBold ? bold : font;
    const availableWidth = Math.max(1, (right - left) * scaleX - 2);
    const initialSize = baseSize * scaleX;
    const measuredWidth = face.widthOfTextAtSize(text, initialSize);
    const fontSize = measuredWidth > availableWidth ? initialSize * availableWidth / measuredWidth : initialSize;
    const textWidth = face.widthOfTextAtSize(text, fontSize);
    const xLeft = left * scaleX;
    const xRight = right * scaleX;
    const x = align === 'left' ? xLeft + 1 : align === 'right' ? xRight - textWidth - 1 : (xLeft + xRight - textWidth) / 2;
    const centerFromBottom = height - centerY * scaleY;
    const y = centerFromBottom - face.heightAtSize(fontSize) / 2;
    page.drawText(text, { x, y, size: fontSize, font: face, color: rgb(0.08, 0.12, 0.19) });
  };

  const [year, month] = bill.month.split('-').map(Number);
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  drawInCell(party.name, 50.25, 282, 90.375, 8, false, 'left');
  drawInCell(monthLabel, 501.75, 584.25, 88.125, 8, true);
  drawInCell(new Date(bill.createdAt).toLocaleDateString('en-IN'), 736.5, 807.75, 90.375, 8, false, 'left');

  const dayColumnEdges = [
    191.625, 206.625, 222.375, 238.125, 253.875, 269.625, 285.375, 300.375,
    316.125, 331.875, 347.625, 363.375, 378.375, 394.125, 409.875, 425.625,
    441.375, 456.375, 472.125, 487.875, 503.625, 519.375, 535.125, 550.125,
    565.875, 581.625, 597.375, 613.125, 628.125, 643.875, 659.625, 675.375
  ];
  const totalCell = { left: 675.75, right: 715.5 };
  const rateCell = { left: 715.5, right: 756 };
  const amountCell = { left: 756, right: 807.75 };
  const linesByRow = [...items]
    .sort((a, b) => (a.rowNumber ?? a.sequence) - (b.rowNumber ?? b.sequence))
    .slice(0, 29);
  linesByRow.forEach((line, index) => {
    const rowIndex = (line.rowNumber ?? index + 1) - 1;
    const centerY = MONTHLY_ITEM_ROW_CENTERS[rowIndex];
    if (centerY == null) return;
    // Blank rows on the source form are available for custom resort items.
    if (rowIndex >= 23) drawInCell(line.description, 56.25, 191.25, centerY, 6.7, false, 'left');
    line.dailyQuantities.forEach((quantity, dayIndex) => {
      if (!quantity) return;
      drawInCell(String(quantity), dayColumnEdges[dayIndex], dayColumnEdges[dayIndex + 1], centerY, 6.2);
    });
    if (line.totalQuantity) drawInCell(String(line.totalQuantity), totalCell.left, totalCell.right, centerY, 6.4, true);
    if (line.rate) drawInCell(formatINRPlain(line.rate), rateCell.left, rateCell.right, centerY, 6.1);
    if (line.amount) drawInCell(formatINRPlain(line.amount), amountCell.left, amountCell.right, centerY, 6.1);
  });

  const totalQty = items.reduce((sum, item) => sum + item.totalQuantity, 0);
  const totalRowCenterY = 455.25;
  drawInCell(String(totalQty), totalCell.left, totalCell.right, totalRowCenterY, 7, true);
  drawInCell(formatINRPlain(bill.totalAmount), amountCell.left, amountCell.right, totalRowCenterY, 7, true);
  // The template already prints "RUPEES" and "ONLY" around its blank line.
  drawInCell(formatINRPlain(bill.totalAmount), 80.25, 511.5, 570.375, 8, true);
  if (business?.name && business.name !== 'Shree Laundry') {
    drawInCell(business.name, 667.5, 807.75, 570.375, 7, true);
  }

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
