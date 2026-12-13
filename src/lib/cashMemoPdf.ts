import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Invoice, InvoiceItem, Party } from '../db/types';
import { formatINRPlain } from './money';
import { formatIST } from './time';

export interface RenderInput {
  party: Party;
  invoice: Invoice;
  lines: InvoiceItem[];
}

// The coordinates below are measured from the supplied one-page A4 cash-memo
// PDF, not estimated from a photo. Canvas coordinates use a top-left origin.
export const CASH_MEMO_PAGE = { width: 594.96, height: 841.92 } as const;
export const CASH_MEMO_ROW_BASELINES = [
  180, 198.75, 216.75, 235.5, 253.5, 272.25, 291, 309, 327.75, 345.75,
  364.5, 382.5, 401.25, 419.25, 438, 456.75, 474.75, 493.5, 511.5, 530.25,
  548.25, 567, 585.75, 603.75, 622.5, 640.5, 659.25, 677.25, 696
] as const;
export const CASH_MEMO_TOTAL_BASELINE = 714;

// Right edges of the printed PDF columns, inset just enough to keep glyphs
// clear of the vertical rules (measured from the bundled PDF template).
const COLUMN_RIGHTS = { rate: 406.375, quantity: 461.875, amount: 547.375 } as const;
const DEFAULT_MEMO_DESCRIPTIONS = [
  'Duvet cover single', 'Duvet cover double', 'Bedsheet single', 'Bedsheet double',
  'Bath towel', 'Pool towel', 'Hand towel', 'Face towel', 'Pillow cover', 'Bath mat',
  'Foot mat', 'Bed Cover', 'Duvet', 'Blanket single', 'Blanket double', 'Shower curtain',
  'Shier curtain', 'Heavy curtain', 'Cushion cover', 'Tablet cloth single',
  'Table cloth double', 'Duster', 'Uniform'
] as const;
const DESCRIPTION_X = 95;
const DESCRIPTION_MAX_WIDTH = 248;
const FONT_SIZE = 9.5;
const RENDER_SCALE = 2.5;
const OVERLAY_SCALE = 3;

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

let templateBytesPromise: Promise<Uint8Array> | undefined;

async function loadTemplateBytes(): Promise<Uint8Array> {
  if (!templateBytesPromise) {
    templateBytesPromise = fetch(`${import.meta.env.BASE_URL}cashmemo.pdf`)
      .then(async (response) => {
        if (!response.ok) throw new Error('CASH_MEMO_PDF_UNAVAILABLE');
        return new Uint8Array(await response.arrayBuffer());
      })
      .catch((error) => {
        templateBytesPromise = undefined;
        throw error;
      });
  }
  // PDF.js may transfer its input buffer to its worker; always give it a copy.
  return (await templateBytesPromise).slice();
}

export interface CashMemoRowValues {
  rowNumber: number;
  baseline: number;
  description?: string;
  rate: string;
  quantity: string;
  amount: string;
}

export interface CashMemoValues {
  invoiceNumber: string;
  date: string;
  partyName: string;
  rows: CashMemoRowValues[];
  total: string;
}

export function buildCashMemoValues(input: RenderInput): CashMemoValues {
  const ist = formatIST(input.invoice.invoiceTime);
  const rows: CashMemoRowValues[] = [];
  for (const line of input.lines) {
    if (line.quantity <= 0) continue;
    const rowNumber = line.rowNumber ?? line.sequence;
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 29) continue;
    rows.push({
      rowNumber,
      baseline: CASH_MEMO_ROW_BASELINES[rowNumber - 1],
      description: line.description,
      rate: formatINRPlain(line.rate),
      quantity: String(line.quantity),
      amount: formatINRPlain(line.quantity * line.rate)
    });
  }
  rows.sort((a, b) => a.rowNumber - b.rowNumber);

  const totalPaise = input.lines.reduce(
    (total, line) => total + line.quantity * line.rate,
    0
  );

  return {
    invoiceNumber: input.invoice.invoiceNumber,
    date: ist.date,
    partyName: input.party.name,
    rows,
    total: formatINRPlain(totalPaise)
  };
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  align: CanvasTextAlign = 'left'
): void {
  ctx.textAlign = align;
  ctx.fillText(text, x, y, maxWidth);
}

function drawCashMemoValues(ctx: CanvasRenderingContext2D, values: CashMemoValues, partyType: Party['type']): void {
  ctx.save();
  ctx.fillStyle = '#172033';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `${FONT_SIZE}px Arial, sans-serif`;

  // Invoice number follows the printed "No.:" label.
  fitText(ctx, values.invoiceNumber, 70, 118.5, 125);

  // Cover the blank date line in the source PDF, then print the actual date.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(425, 103, 126, 20);
  ctx.fillStyle = '#172033';
  fitText(ctx, 'Date:', 430, 118.5, 33);
  fitText(ctx, values.date, 463, 118.5, 83);

  // The memo's "To" line is the recipient/resort field.
  fitText(ctx, values.partyName, 72, 138, 470);

  // The printed linen descriptions belong only to resort invoices. Clear that
  // column for client apparel invoices so no preprinted linen names are shown.
  if (partyType === 'client') {
    const left = 56;
    const right = 348;
    for (const baseline of CASH_MEMO_ROW_BASELINES) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(left, baseline - 9, right - left, 18);
    }
    // Restore the horizontal rules through the description column after
    // clearing its preprinted linen names. Keep serial numbers and columns.
    ctx.strokeStyle = '#46556d';
    ctx.lineWidth = 0.6;
    for (const baseline of CASH_MEMO_ROW_BASELINES) {
      for (const edge of [baseline - 9.3, baseline + 9.3]) {
        ctx.beginPath();
        ctx.moveTo(left, edge);
        ctx.lineTo(right, edge);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#172033';
  } else {
    for (const row of values.rows) {
      const printedName = DEFAULT_MEMO_DESCRIPTIONS[row.rowNumber - 1];
      if (row.rowNumber <= 23 && row.description !== printedName) {
        // Preserve the grid while replacing only this row's old printed label.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(92.5, row.baseline - 9, 254, 11);
      }
    }
    ctx.fillStyle = '#172033';
  }

  for (const row of values.rows) {
    const printedName = DEFAULT_MEMO_DESCRIPTIONS[row.rowNumber - 1];
    const customOrRenamed = partyType === 'client' || row.rowNumber >= 24 || row.description !== printedName;
    if (row.description && customOrRenamed) {
      fitText(ctx, row.description, DESCRIPTION_X, row.baseline, DESCRIPTION_MAX_WIDTH);
    }
    fitText(ctx, row.rate, COLUMN_RIGHTS.rate, row.baseline, 56, 'right');
    fitText(ctx, row.quantity, COLUMN_RIGHTS.quantity, row.baseline, 51, 'right');
    fitText(ctx, row.amount, COLUMN_RIGHTS.amount, row.baseline, 80, 'right');
  }

  // The template's printed "Total" label is already in the total row.
  fitText(ctx, values.total, COLUMN_RIGHTS.amount, CASH_MEMO_TOTAL_BASELINE, 80, 'right');
  ctx.restore();
}

async function makeOverlayPng(input: RenderInput): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CASH_MEMO_PAGE.width * OVERLAY_SCALE);
  canvas.height = Math.round(CASH_MEMO_PAGE.height * OVERLAY_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
  ctx.scale(OVERLAY_SCALE, OVERLAY_SCALE);
  drawCashMemoValues(ctx, buildCashMemoValues(input), input.party.type);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('OVERLAY_RENDER_FAILED'));
    }, 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function invoiceToPdfBlob(input: RenderInput): Promise<Blob> {
  const [templateBytes, overlayBytes] = await Promise.all([
    loadTemplateBytes(),
    makeOverlayPng(input)
  ]);
  const pdf = await PDFDocument.load(templateBytes);
  const page = pdf.getPages()[0];
  if (!page) throw new Error('CASH_MEMO_PDF_HAS_NO_PAGE');
  const { width, height } = page.getSize();
  const overlay = await pdf.embedPng(overlayBytes);
  page.drawImage(overlay, { x: 0, y: 0, width, height });
  const bytes = await pdf.save();
  const pdfBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(pdfBuffer).set(bytes);
  return new Blob([pdfBuffer], { type: 'application/pdf' });
}

export async function renderInvoiceCanvas(input: RenderInput): Promise<HTMLCanvasElement> {
  const templateBytes = await loadTemplateBytes();
  const task = pdfjs.getDocument({ data: templateBytes });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: RENDER_SCALE });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    ctx.save();
    ctx.scale(RENDER_SCALE, RENDER_SCALE);
    drawCashMemoValues(ctx, buildCashMemoValues(input), input.party.type);
    ctx.restore();
    return canvas;
  } finally {
    await task.destroy();
  }
}
