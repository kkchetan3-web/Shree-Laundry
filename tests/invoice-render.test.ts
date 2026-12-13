import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Invoice, InvoiceItem, Party } from '../src/db/types';
import {
  buildCashMemoValues,
  CASH_MEMO_ROW_BASELINES,
  invoiceToPdfBlob
} from '../src/lib/cashMemoPdf';
import type { RenderInput } from '../src/lib/cashMemoPdf';

const party: Party = {
  id: 1,
  type: 'resort',
  name: 'Sample Resort',
  status: 'active',
  createdAt: 1
};
const invoice: Invoice = {
  id: 1,
  invoiceNumber: 'CM-001',
  partyId: 1,
  invoiceTime: Date.UTC(2026, 11, 13),
  totalQuantity: 5,
  grandTotal: 0, // display is recalculated from frozen invoice lines
  status: 'confirmed',
  createdAt: 1
};
const onePixelPng = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII='),
  (character) => character.charCodeAt(0)
);

afterEach(() => vi.unstubAllGlobals());

function line(overrides: Partial<InvoiceItem>): InvoiceItem {
  return {
    id: 1,
    invoiceId: 1,
    itemId: 1,
    description: 'Bath towel',
    quantity: 3,
    rate: 12345,
    amount: 1, // output amount must be derived from quantity x rate
    sequence: 1,
    rowNumber: 1,
    ...overrides
  };
}

describe('PDF cash-memo invoice layout', () => {
  it('loads the supplied one-page A4 PDF as the invoice background', async () => {
    const source = await readFile(new URL('../public/cashmemo.pdf', import.meta.url));
    const pdf = await PDFDocument.load(source);
    expect(pdf.getPages()).toHaveLength(1);
    const { width, height } = pdf.getPages()[0].getSize();
    expect(width).toBeCloseTo(595, 0);
    expect(height).toBeCloseTo(842, 0);
  });

  it('exports a valid PDF by layering invoice data over the supplied source PDF', async () => {
    const source = await readFile(new URL('../public/cashmemo.pdf', import.meta.url));
    const context = {
      save: () => {},
      restore: () => {},
      scale: () => {},
      fillRect: () => {},
      fillText: () => {},
      textAlign: 'left',
      textBaseline: 'alphabetic',
      fillStyle: '#000',
      font: '10px Arial'
    } as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob: (callback: (blob: Blob | null) => void) =>
        callback(new Blob([onePixelPng], { type: 'image/png' }))
    } as unknown as HTMLCanvasElement;
    vi.stubGlobal('document', { createElement: () => canvas });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(source)));

    const blob = await invoiceToPdfBlob({
      party,
      invoice,
      lines: [line({ rowNumber: 1 })]
    });
    expect(blob.type).toBe('application/pdf');
    const generated = await PDFDocument.load(await blob.arrayBuffer());
    expect(generated.getPages()).toHaveLength(1);
    expect(generated.getPages()[0].getSize().width).toBeCloseTo(595, 0);
  });

  it('places amounts in the exact memo row and prints all three numeric columns', () => {
    const lines = [
      line({ id: 1, rowNumber: 1, sequence: 1 }),
      line({
        id: 24,
        itemId: 24,
        rowNumber: 24,
        sequence: 24,
        description: 'Custom table cloth',
        quantity: 2,
        rate: 2500,
        amount: 0
      })
    ];
    const input: RenderInput = { party, invoice, lines };
    const values = buildCashMemoValues(input);

    expect(values.invoiceNumber).toBe('CM-001');
    expect(values.partyName).toBe('Sample Resort');
    expect(values.date).toBe('13/12/2026');
    expect(values.rows).toEqual([
      {
        rowNumber: 1,
        baseline: CASH_MEMO_ROW_BASELINES[0],
        description: 'Bath towel',
        rate: '123.45',
        quantity: '3',
        amount: '370.35'
      },
      {
        rowNumber: 24,
        baseline: CASH_MEMO_ROW_BASELINES[23],
        description: 'Custom table cloth',
        rate: '25.00',
        quantity: '2',
        amount: '50.00'
      }
    ]);
    expect(values.total).toBe('420.35');
  });

  it('carries owner-edited item names through to new invoice PDFs', () => {
    const values = buildCashMemoValues({
      party,
      invoice,
      lines: [line({ rowNumber: 5, sequence: 5, description: 'Bath sheet' })]
    });
    expect(values.rows[0]).toMatchObject({ rowNumber: 5, description: 'Bath sheet' });
  });

  it('does not position out-of-range items outside the 29 printed rows', () => {
    const input: RenderInput = {
      party,
      invoice,
      lines: [line({ rowNumber: 30, sequence: 30 })]
    };
    expect(buildCashMemoValues(input).rows).toEqual([]);
  });
});
