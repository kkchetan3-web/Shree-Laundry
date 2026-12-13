import {
  AlignmentType,
  BorderStyle,
  Document,
  PageOrientation,
  PageBreak,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType
} from 'docx';
import { db } from '../db/database';
import type { MonthlyBillItem } from '../db/types';
import { getMonthlyBill, monthlyAmountInWords } from './monthlyBill';
import { formatINRPlain } from './money';

const PAGE_WIDTH = 16838; // A4 landscape, in twips
const PAGE_HEIGHT = 11906;
const SIDE_MARGIN = 424;
const TABLE_WIDTH = PAGE_WIDTH - SIDE_MARGIN * 2;
const NO_WIDTH = 550;
const DESCRIPTION_WIDTH = 2600;
const TOTAL_WIDTH = 1050;
const RATE_WIDTH = 1100;
const AMOUNT_WIDTH = 1500;
const FIXED_WIDTH = NO_WIDTH + DESCRIPTION_WIDTH + TOTAL_WIDTH + RATE_WIDTH + AMOUNT_WIDTH;
const DAY_WIDTH_BUDGET = TABLE_WIDTH - FIXED_WIDTH;
const GRID_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: '789087' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: '789087' },
  left: { style: BorderStyle.SINGLE, size: 4, color: '789087' },
  right: { style: BorderStyle.SINGLE, size: 4, color: '789087' },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 3, color: 'A8B7B0' },
  insideVertical: { style: BorderStyle.SINGLE, size: 3, color: 'A8B7B0' }
};

function paragraph(text: string, options: { size?: number; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number } = {}) {
  return new Paragraph({
    alignment: options.align,
    spacing: { before: 0, after: options.after ?? 50, line: 240 },
    children: [new TextRun({ text, font: 'Arial', size: options.size ?? 18, bold: options.bold ?? false })]
  });
}

function makeCell(text: string, width: number, options: { size?: number; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; fill?: string } = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 30, bottom: 30, left: 35, right: 35 },
    borders: GRID_BORDERS,
    shading: options.fill ? { fill: options.fill } : undefined,
    children: [new Paragraph({
      alignment: options.align ?? AlignmentType.CENTER,
      spacing: { before: 0, after: 0, line: 220 },
      children: [new TextRun({ text, font: 'Arial', size: options.size ?? 18, bold: options.bold ?? false })]
    })]
  });
}

function pageHeader(partyName: string, monthLabel: string, dateLabel: string, dayRange: string) {
  return [
    paragraph('SHREE LAUNDRY · MONTHLY BILL', { size: 25, bold: true, align: AlignmentType.CENTER, after: 75 }),
    paragraph(`Resort / Client: ${partyName}     Billing month: ${monthLabel}     Prepared: ${dateLabel}`, { size: 19, bold: true, after: 40 }),
    paragraph(`DAILY QUANTITIES · DAYS ${dayRange}`, { size: 18, bold: true, after: 55 })
  ];
}

function makeDailyTable(items: MonthlyBillItem[], startDay: number, endDay: number) {
  const dayNumbers = Array.from({ length: endDay - startDay + 1 }, (_, i) => startDay + i);
  const dayWidth = Math.floor(DAY_WIDTH_BUDGET / dayNumbers.length);
  const widths = [NO_WIDTH, DESCRIPTION_WIDTH, ...dayNumbers.map(() => dayWidth), TOTAL_WIDTH, RATE_WIDTH, AMOUNT_WIDTH];
  const headerCells = [
    makeCell('NO.', NO_WIDTH, { size: 16, bold: true, fill: 'E7EFEA' }),
    makeCell('ITEM DESCRIPTION', DESCRIPTION_WIDTH, { size: 16, bold: true, fill: 'E7EFEA', align: AlignmentType.LEFT }),
    ...dayNumbers.map((day, index) => makeCell(String(day), widths[index + 2], { size: 16, bold: true, fill: 'E7EFEA' })),
    makeCell('TOTAL', TOTAL_WIDTH, { size: 16, bold: true, fill: 'E7EFEA' }),
    makeCell('RATE', RATE_WIDTH, { size: 16, bold: true, fill: 'E7EFEA' }),
    makeCell('AMOUNT', AMOUNT_WIDTH, { size: 16, bold: true, fill: 'E7EFEA' })
  ];
  const rows = [new TableRow({ children: headerCells, tableHeader: true, cantSplit: true })];
  for (const [index, item] of items.entries()) {
    const cells = [
      makeCell(String(item.rowNumber ?? index + 1), NO_WIDTH, { size: 18 }),
      makeCell(item.description, DESCRIPTION_WIDTH, { size: 18, align: AlignmentType.LEFT }),
      ...dayNumbers.map((day) => makeCell(item.dailyQuantities[day - 1] ? String(item.dailyQuantities[day - 1]) : '', dayWidth, { size: 20, bold: Boolean(item.dailyQuantities[day - 1]) })),
      makeCell(item.totalQuantity ? String(item.totalQuantity) : '', TOTAL_WIDTH, { size: 20, bold: Boolean(item.totalQuantity) }),
      makeCell(item.rate ? formatINRPlain(item.rate) : '', RATE_WIDTH, { size: 18 }),
      makeCell(item.amount ? formatINRPlain(item.amount) : '', AMOUNT_WIDTH, { size: 18, bold: Boolean(item.amount) })
    ];
    rows.push(new TableRow({ children: cells, cantSplit: true }));
  }
  return new Table({
    rows,
    width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    alignment: AlignmentType.CENTER,
    borders: GRID_BORDERS
  });
}

/** Creates an editable Word document with the daily columns split across two wide, readable pages. */
export async function monthlyBillDocxBlob(billId: number): Promise<Blob> {
  const saved = await getMonthlyBill(billId);
  if (!saved) throw new Error('MONTHLY_BILL_NOT_FOUND');
  const [party, business] = await Promise.all([
    db.parties.get(saved.bill.partyId),
    db.business.get('business')
  ]);
  if (!party) throw new Error('MONTHLY_BILL_NOT_FOUND');

  const items = [...saved.items].sort((a, b) => (a.rowNumber ?? a.sequence) - (b.rowNumber ?? b.sequence)).slice(0, 29);
  const [year, month] = saved.bill.month.split('-').map(Number);
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  });
  const preparedDate = new Date(saved.bill.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
  const preparedBy = business?.proprietor ? `Prepared by: ${business.proprietor}` : '';
  const pageOne = [
    ...pageHeader(party.name, monthLabel, preparedDate, '1–16'),
    makeDailyTable(items, 1, 16)
  ];
  const pageTwo = [
    new Paragraph({ children: [new PageBreak()], spacing: { before: 0, after: 0 } }),
    ...pageHeader(party.name, monthLabel, preparedDate, '17–31'),
    makeDailyTable(items, 17, 31),
    paragraph(`TOTAL QUANTITY: ${items.reduce((sum, item) => sum + item.totalQuantity, 0)}     TOTAL AMOUNT: ₹${formatINRPlain(saved.bill.totalAmount)}`, { size: 20, bold: true, after: 50 }),
    paragraph(`AMOUNT IN WORDS: ${monthlyAmountInWords(saved.bill.totalAmount)}`, { size: 18, bold: true, after: 30 }),
    ...(preparedBy ? [paragraph(preparedBy, { size: 16 })] : [])
  ];
  const document = new Document({
    creator: business?.name ?? 'Shree Laundry',
    title: `Monthly bill · ${party.name} · ${saved.bill.month}`,
    description: 'Editable monthly billing worksheet. The text, labels, and every table cell can be edited in Microsoft Word or a compatible editor.',
    sections: [{
      properties: {
        page: {
          size: { width: PAGE_WIDTH, height: PAGE_HEIGHT, orientation: PageOrientation.LANDSCAPE },
          margin: { top: 360, bottom: 360, left: SIDE_MARGIN, right: SIDE_MARGIN }
        }
      },
      children: [...pageOne, ...pageTwo]
    }]
  });
  return Packer.toBlob(document);
}
