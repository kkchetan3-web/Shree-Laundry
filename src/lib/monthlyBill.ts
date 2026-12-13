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

const MONTHLY_ITEM_ROW_EDGES = [
  108.375, 120.375, 132.375, 143.625, 155.625, 167.625, 178.875, 190.875,
  202.875, 214.125, 226.125, 238.125, 249.375, 261.375, 273.375, 284.625,
  296.625, 308.625, 319.875, 331.875, 343.875, 355.125, 367.125, 379.125,
  390.375, 402.375, 414.375, 425.625, 437.625, 449.625
] as const;

const SMALL_NUMBER_WORDS = [
  'ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
  'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN',
  'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'
];
const TENS_WORDS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
const INDIAN_GROUP_NAMES = ['', 'THOUSAND', 'LAKH', 'CRORE', 'ARAB', 'KHARAB', 'NEEL', 'PADMA', 'SHANKH'];

function underThousandInWords(value: number): string {
  const words: string[] = [];
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  if (hundreds) words.push(`${SMALL_NUMBER_WORDS[hundreds]} HUNDRED`);
  if (remainder) {
    if (hundreds) words.push('AND');
    if (remainder < 20) words.push(SMALL_NUMBER_WORDS[remainder]);
    else {
      words.push(TENS_WORDS[Math.floor(remainder / 10)]);
      if (remainder % 10) words.push(SMALL_NUMBER_WORDS[remainder % 10]);
    }
  }
  return words.join(' ');
}

function indianIntegerInWords(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('INVALID_AMOUNT_IN_PAISE');
  if (value === 0) return 'ZERO';
  const groups: number[] = [value % 1000];
  let remaining = Math.floor(value / 1000);
  while (remaining > 0) {
    groups.push(remaining % 100);
    remaining = Math.floor(remaining / 100);
  }
  const parts: string[] = [];
  for (let index = groups.length - 1; index >= 0; index--) {
    if (!groups[index]) continue;
    const groupName = INDIAN_GROUP_NAMES[index];
    if (groupName === undefined) throw new Error('AMOUNT_IN_PAISE_TOO_LARGE');
    parts.push(`${underThousandInWords(groups[index])}${groupName ? ` ${groupName}` : ''}`);
  }
  return parts.join(' ');
}

/** Complete rupee wording for the printable bill and editable Word file. */
export function monthlyAmountInWords(amountInPaise: number): string {
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise < 0) throw new Error('INVALID_AMOUNT_IN_PAISE');
  const rupees = Math.floor(amountInPaise / 100);
  const paise = amountInPaise % 100;
  return paise
    ? `${indianIntegerInWords(rupees)} RUPEES AND ${indianIntegerInWords(paise)} PAISE ONLY`
    : `${indianIntegerInWords(rupees)} RUPEES ONLY`;
}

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
    (invoice) => invoice.status === 'confirmed' && invoice.deletedAt == null && invoice.invoiceTime >= from && invoice.invoiceTime < until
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

  const catalogItems = (await db.items.toArray())
    .filter((item) => (item.catalog ?? 'resort') === 'resort')
    .sort((a, b) => a.rowNumber - b.rowNumber);
  const configuredRates = await db.rates.where('partyId').equals(partyId).toArray();
  const rateByItem = new Map(configuredRates.filter((rate) => rate.status === 'active').map((rate) => [rate.itemId, rate.rate]));
  // Keep all 29 physical rows in each saved sheet, including zero-quantity
  // rows, so edited inventory descriptions can be printed from the snapshot.
  const entries = catalogItems.map((item) => {
    const data = dailyByItem.get(item.id!);
    const dailyQuantities = data?.quantities ?? Array(31).fill(0);
    const totalQuantity = dailyQuantities.reduce((sum, quantity) => sum + quantity, 0);
    const rate = rateByItem.get(item.id!) ?? data?.rates[0] ?? 0;
    return {
      itemId: item.id!,
      rowNumber: item.rowNumber,
      description: item.description || data?.description || '',
      sequence: item.sequence,
      dailyQuantities,
      totalQuantity,
      rate,
      amount: totalQuantity * rate
    } satisfies Omit<MonthlyBillItem, 'id' | 'billId'>;
  });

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
    align: 'left' | 'center' | 'right' = 'center',
    baselineAligned = false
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
    const y = baselineAligned ? centerFromBottom : centerFromBottom - face.heightAtSize(fontSize) / 2;
    page.drawText(text, { x, y, size: fontSize, font: face, color: rgb(0.08, 0.12, 0.19) });
  };

  const [year, month] = bill.month.split('-').map(Number);
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // Use the exact template text baseline (88.5 pt from the page top), rather
  // than center-aligning large text into the row: that was pushing the letters
  // into the table border and across the printed rules.
  drawInCell(party.name, 50.25, 282, 88.5, 12, true, 'left', true);
  drawInCell(monthLabel, 501.75, 584.25, 88.5, 12, true, 'center', true);
  drawInCell(new Date(bill.createdAt).toLocaleDateString('en-IN'), 736.5, 807.75, 88.5, 12, true, 'left', true);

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
  const savedRowIndexes = new Set(linesByRow.map((line, index) => (line.rowNumber ?? index + 1) - 1));
  // Clear preprinted names only where this saved sheet contains an item
  // snapshot. This keeps older saved sheets readable while new sheets print
  // all 29 current catalog names, including owner edits.
  MONTHLY_ITEM_ROW_CENTERS.forEach((_, rowIndex) => {
    if (!savedRowIndexes.has(rowIndex)) return;
    const top = MONTHLY_ITEM_ROW_EDGES[rowIndex];
    const bottom = MONTHLY_ITEM_ROW_EDGES[rowIndex + 1];
    page.drawRectangle({
      x: 56.9 * scaleX,
      y: height - (bottom - 0.75) * scaleY,
      width: (190.6 - 56.9) * scaleX,
      height: (bottom - top - 1.5) * scaleY,
      color: rgb(1, 1, 1)
    });
  });
  linesByRow.forEach((line, index) => {
    const rowIndex = (line.rowNumber ?? index + 1) - 1;
    const centerY = MONTHLY_ITEM_ROW_CENTERS[rowIndex];
    if (centerY == null) return;
    if (line.description) drawInCell(line.description, 56.25, 191.25, centerY, 8.8, false, 'left');
    line.dailyQuantities.forEach((quantity, dayIndex) => {
      if (!quantity) return;
      drawInCell(String(quantity), dayColumnEdges[dayIndex], dayColumnEdges[dayIndex + 1], centerY, 8.5, true);
    });
    if (line.totalQuantity) drawInCell(String(line.totalQuantity), totalCell.left, totalCell.right, centerY, 9, true);
    if (line.rate) drawInCell(formatINRPlain(line.rate), rateCell.left, rateCell.right, centerY, 8.5, true);
    if (line.amount) drawInCell(formatINRPlain(line.amount), amountCell.left, amountCell.right, centerY, 8.5, true);
  });

  const totalQty = items.reduce((sum, item) => sum + item.totalQuantity, 0);
  const totalRowCenterY = 455.25;
  drawInCell(String(totalQty), totalCell.left, totalCell.right, totalRowCenterY, 9.5, true);
  drawInCell(formatINRPlain(bill.totalAmount), amountCell.left, amountCell.right, totalRowCenterY, 9.5, true);
  // Replace the old numeric blank and printed RUPEES/ONLY labels with the full
  // amount in words, so paise values read unambiguously and the rule never
  // strikes through the text.
  page.drawRectangle({
    x: 30 * scaleX,
    y: height - 574 * scaleY,
    width: 520 * scaleX,
    height: 18 * scaleY,
    color: rgb(1, 1, 1)
  });
  drawInCell(monthlyAmountInWords(bill.totalAmount), 32, 548, 568.5, 10.5, true, 'center', true);
  if (business?.name && business.name !== 'Shree Laundry') {
    // Replace the template's default signature instead of printing over it.
    page.drawRectangle({
      x: 665.5 * scaleX,
      y: height - 573.5 * scaleY,
      width: (809 - 665.5) * scaleX,
      height: 16.5 * scaleY,
      color: rgb(1, 1, 1)
    });
    drawInCell(`For ${business.name}`, 667.5, 807.75, 562.5, 9.5, true, 'right');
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
