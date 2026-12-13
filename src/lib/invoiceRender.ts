import type {
  Business,
  Invoice,
  InvoiceItem,
  InvoiceTemplate,
  Party
} from '../db/types';
import { formatINR } from './money';
import { formatIST } from './time';

export interface RenderInput {
  template: InvoiceTemplate;
  business: Business;
  party: Party;
  invoice: Invoice;
  lines: InvoiceItem[]; // already ordered by sequence
}

const RENDER_SCALE = 2; // hi-res output

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function renderInvoiceCanvas(input: RenderInput): Promise<HTMLCanvasElement> {
  const w = input.template.width || 800;
  const h = input.template.height || 1130;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * RENDER_SCALE);
  canvas.height = Math.round(h * RENDER_SCALE);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(RENDER_SCALE, RENDER_SCALE);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  if (input.template.imageData) {
    try {
      const img = await loadImage(input.template.imageData);
      ctx.drawImage(img, 0, 0, w, h);
      drawOverlayFields(ctx, w, h, input);
    } catch {
      drawDefaultMemo(ctx, w, h, input);
    }
  } else {
    drawDefaultMemo(ctx, w, h, input);
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// Overlay fields for an uploaded template image
// ---------------------------------------------------------------------------

interface FieldContext {
  business: Business;
  party: Party;
  invoice: Invoice;
  date: string;
  time: string;
}

function resolveField(key: string, c: FieldContext): string {
  switch (key) {
    case 'businessName':
      return c.business.name;
    case 'proprietor':
      return c.business.proprietor;
    case 'address':
      return c.business.address ?? '';
    case 'invoiceNumber':
      return c.invoice.invoiceNumber;
    case 'partyName':
      return (c.party.type === 'resort' ? 'Resort: ' : 'Client: ') + c.party.name;
    case 'date':
      return c.date;
    case 'time':
      return 'Time: ' + c.time;
    case 'grandTotal':
      return formatINR(c.invoice.grandTotal);
    default:
      return '';
  }
}

function drawOverlayFields(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  input: RenderInput
): void {
  const ist = formatIST(input.invoice.invoiceTime);
  const fc: FieldContext = {
    business: input.business,
    party: input.party,
    invoice: input.invoice,
    date: ist.date,
    time: ist.time
  };
  for (const f of input.template.fields) {
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'middle';
    const maxWidth =
      f.key === 'invoiceNumber' ? w * 0.18 :
      f.key === 'partyName' ? w * 0.54 :
      f.key === 'date' || f.key === 'time' ? w * 0.27 :
      f.key === 'grandTotal' ? w * 0.32 : w * 0.9;
    drawFitText(ctx, resolveField(f.key, fc), f.x * w, f.y * h, maxWidth, f.align, f.size);
    ctx.restore();
  }

  // Optional item table drawn over the printed memo's item area.
  const box = input.template.itemsBox;
  if (box) {
    drawItemTable(
      ctx,
      box.x * w,
      box.y * h,
      box.w * w,
      box.rowH * h,
      box.fontSize,
      box.useMemoRows === true,
      input
    );
  }
}

function drawItemTable(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  rowH: number,
  fontSize: number,
  useMemoRows: boolean,
  input: RenderInput
): void {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'middle';

  const lines = input.lines.filter((line) => line.quantity > 0);
  const seenRows = new Set<number>();
  lines.forEach((line, index) => {
    const memoRow = line.rowNumber ?? line.itemId;
    const rowIndex = useMemoRows ? memoRow - 1 : index;
    if (rowIndex < 0 || rowIndex >= 29 || seenRows.has(rowIndex)) return;
    seenRows.add(rowIndex);
    const cy = y + rowH * (rowIndex + 0.5);

    if (useMemoRows) {
      // The printed cash memo already contains serial numbers and descriptions
      // for rows 1–23. Only write the variable columns; rows 24–29 are blank,
      // so their owner-entered description is printed as well.
      if (memoRow >= 24 && line.description !== '(blank item)') {
        drawFitText(ctx, line.description, x + width * 0.095, cy, width * 0.43, 'left', fontSize);
      }
      drawFitText(ctx, String(line.quantity), x + width * 0.806, cy, width * 0.075, 'right', fontSize);
      drawFitText(ctx, formatINR(line.rate), x + width * 0.694, cy, width * 0.09, 'right', fontSize);
      drawFitText(ctx, formatINR(line.amount), x + width * 0.994, cy, width * 0.15, 'right', fontSize);
    } else {
      const srW = width * 0.08;
      const descW = width * 0.5;
      const qtyW = width * 0.14;
      const rateW = width * 0.14;
      drawFitText(ctx, String(index + 1), x + srW - 4, cy, srW - 8, 'right', fontSize);
      drawFitText(ctx, line.description, x + srW + 8, cy, descW - 18, 'left', fontSize);
      drawFitText(ctx, String(line.quantity), x + srW + descW + qtyW - 4, cy, qtyW - 8, 'right', fontSize);
      drawFitText(ctx, formatINR(line.rate), x + srW + descW + qtyW + width * 0.14 - 4, cy, width * 0.14 - 8, 'right', fontSize);
      drawFitText(ctx, formatINR(line.amount), x + width - 4, cy, width * 0.14, 'right', fontSize);
    }
  });
  ctx.restore();
}

function drawFitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  align: CanvasTextAlign,
  baseSize: number
): void {
  ctx.save();
  ctx.textAlign = align;
  let size = baseSize;
  ctx.font = `${size}px Arial, sans-serif`;
  while (size > 7 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${size}px Arial, sans-serif`;
  }
  // Last-resort truncation prevents a long value from writing across columns.
  let visible = text;
  while (visible.length > 1 && ctx.measureText(visible).width > maxWidth) {
    visible = visible.slice(0, -1);
  }
  ctx.fillText(visible, x, y, maxWidth);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Default (no-image) cash memo layout
// ---------------------------------------------------------------------------

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function drawDefaultMemo(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  input: RenderInput
): void {
  const m = 44;
  const ist = formatIST(input.invoice.invoiceTime);

  // Header
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, w, 8);
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillText(input.business.name.toUpperCase(), w / 2, 70);
  ctx.font = '15px Arial, sans-serif';
  ctx.fillStyle = '#374151';
  ctx.fillText('Proprietor: ' + input.business.proprietor, w / 2, 98);

  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(m, 120);
  ctx.lineTo(w - m, 120);
  ctx.stroke();

  // Info block
  ctx.textAlign = 'left';
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 17px Arial, sans-serif';
  const partyLabel = input.party.type === 'resort' ? 'Resort' : 'Client';
  ctx.fillText(partyLabel + ':', m, 158);
  ctx.font = '17px Arial, sans-serif';
  ctx.fillText(input.party.name, m + 70, 158);

  ctx.textAlign = 'right';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillText('Invoice No: ' + input.invoice.invoiceNumber, w - m, 158);
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText('Date: ' + ist.date, w - m, 184);
  ctx.fillText('Time: ' + ist.time, w - m, 208);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(m, 228);
  ctx.lineTo(w - m, 228);
  ctx.stroke();

  // Table header
  const colSr = m;
  const colDesc = m + 48;
  const colQtyR = w - m - 300;
  const colRateR = w - m - 200;
  const colAmtR = w - m;
  const headerY = 248;
  const headerH = 34;
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(m, headerY, w - 2 * m, headerH);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('Sr', colSr + 6, headerY + headerH / 2);
  ctx.fillText('Item Description', colDesc, headerY + headerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText('Qty', colQtyR, headerY + headerH / 2);
  ctx.fillText('Rate', colRateR, headerY + headerH / 2);
  ctx.fillText('Amount', colAmtR, headerY + headerH / 2);

  // Fit every possible memo row above the footer instead of clipping invoices
  // with many line items. The default canvas has room for all 29 rows.
  const billLines = input.lines.filter((line) => line.quantity > 0);
  const rowH = billLines.length
    ? Math.min(34, (h - 130 - headerY - headerH - 40) / billLines.length)
    : 34;
  let y = headerY + headerH;
  billLines.forEach((line, index) => {
    if (index % 2 === 1) {
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(m, y, w - 2 * m, rowH);
    }
    ctx.fillStyle = '#111827';
    ctx.font = '14px Arial, sans-serif';
    const cy = y + rowH / 2;
    drawFitText(ctx, String(index + 1), colSr + 6, cy, colDesc - colSr - 12, 'left', 14);
    drawFitText(ctx, line.description, colDesc, cy, colQtyR - colDesc - 10, 'left', 14);
    drawFitText(ctx, String(line.quantity), colQtyR, cy, colRateR - colQtyR - 8, 'right', 14);
    drawFitText(ctx, formatINR(line.rate), colRateR, cy, colAmtR - colRateR - 8, 'right', 14);
    drawFitText(ctx, formatINR(line.amount), colAmtR, cy, colAmtR - colRateR - 8, 'right', 14);
    y += rowH;
  });

  // Total row
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(m, y, w - 2 * m, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 17px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('GRAND TOTAL', colDesc, y + 20);
  ctx.textAlign = 'right';
  ctx.fillText(formatINR(input.invoice.grandTotal), colAmtR, y + 20);
  y += 40;

  // Footer
  ctx.fillStyle = '#374151';
  ctx.font = '14px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Total Pieces: ' + input.invoice.totalQuantity, w / 2, y + 40);
  ctx.fillText('Thank you for your business', w / 2, h - 70);
  ctx.textAlign = 'right';
  ctx.fillText('Signature', w - m, h - 40);
}
