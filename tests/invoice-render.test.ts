import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Business, Invoice, InvoiceItem, InvoiceTemplate, Party } from '../src/db/types';
import { renderInvoiceCanvas, type RenderInput } from '../src/lib/invoiceRender';

interface DrawCall { text: string; x: number; y: number }

function installCanvasMock() {
  const calls: DrawCall[] = [];
  const ctx = {
    scale: () => {},
    fillRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    drawImage: () => {},
    save: () => {},
    restore: () => {},
    measureText: (text: string) => ({ width: text.length * 9 }),
    fillText: (text: string, x: number, y: number) => calls.push({ text, x, y })
  } as unknown as CanvasRenderingContext2D;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx
  } as unknown as HTMLCanvasElement;
  vi.stubGlobal('document', { createElement: () => canvas });
  return { calls, canvas };
}

afterEach(() => vi.unstubAllGlobals());

const business: Business = {
  id: 'business', name: 'Shree Laundry', proprietor: 'S. M. Dhargalkar', updatedAt: 1
};
const party: Party = {
  id: 1, type: 'resort', name: 'Test Resort', status: 'active', createdAt: 1
};
const invoice: Invoice = {
  id: 1, invoiceNumber: 'QA-001', partyId: 1, invoiceTime: Date.UTC(2026, 11, 13),
  totalQuantity: 1, grandTotal: 12345, status: 'confirmed', createdAt: 1
};

describe('invoice canvas layout logic (mock canvas; not a visual browser test)', () => {
  it('keeps all 29 invoice lines and long descriptions inside the built-in page', async () => {
    const { calls, canvas } = installCanvasMock();
    const lines: InvoiceItem[] = Array.from({ length: 29 }, (_, i) => ({
      id: i + 1,
      invoiceId: 1,
      itemId: i + 1,
      description: `Laundry row ${i + 1} — a deliberately long custom item description for layout QA`,
      quantity: i === 28 ? 2_000_000 : i + 1,
      rate: 12345,
      amount: (i === 28 ? 2_000_000 : i + 1) * 12345,
      sequence: i + 1,
      rowNumber: i + 1
    }));
    const input: RenderInput = {
      template: { id: 'default', name: 'Built in', width: 800, height: 1130, fields: [], updatedAt: 1 },
      business,
      party,
      invoice: { ...invoice, totalQuantity: 2_000_406, grandTotal: 12345 * 2_000_406 },
      lines
    };

    await renderInvoiceCanvas(input);
    const renderedDescriptions = calls.filter((call) => call.text.startsWith('Laundry row '));
    expect(renderedDescriptions).toHaveLength(29);
    expect(Math.max(...renderedDescriptions.map((call) => call.y))).toBeLessThan(1000);
    expect(canvas.height).toBe(2260);
    expect(calls.some((call) => call.text === '2000000')).toBe(true);
  });

  it('uses the printed memo row number for a fixed-row invoice overlay', async () => {
    const { calls } = installCanvasMock();
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    }
    vi.stubGlobal('Image', FakeImage);
    const template: InvoiceTemplate = {
      id: 'default', name: 'Cash memo', imageData: 'data:image/jpeg;base64,AA==',
      width: 864, height: 1152, fields: [], updatedAt: 1,
      itemsBox: { x: 0.075, y: 0.202, w: 0.9, rowH: 0.0219, fontSize: 13, useMemoRows: true }
    };
    const lines: InvoiceItem[] = [
      { id: 1, invoiceId: 1, itemId: 1, description: 'Duvet cover single', quantity: 3, rate: 100, amount: 300, sequence: 1, rowNumber: 1 },
      { id: 2, invoiceId: 1, itemId: 29, description: 'Custom row name', quantity: 7, rate: 200, amount: 1400, sequence: 29, rowNumber: 29 }
    ];
    await renderInvoiceCanvas({ template, business, party, invoice, lines });

    const quantityCalls = calls.filter((call) => call.text === '3' || call.text === '7');
    expect(quantityCalls).toHaveLength(2);
    const firstY = quantityCalls.find((call) => call.text === '3')!.y;
    const lastY = quantityCalls.find((call) => call.text === '7')!.y;
    expect(lastY - firstY).toBeCloseTo(28 * 0.0219 * 1152, 0);
    expect(calls.some((call) => call.text === 'Custom row name')).toBe(true);
    expect(calls.some((call) => call.text === 'Duvet cover single')).toBe(false);
  });
});
