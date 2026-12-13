import { describe, expect, it, vi } from 'vitest';
import type { RenderInput } from '../src/lib/invoiceRender';

const { pngBase64 } = vi.hoisted(() => ({
  pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII='
}));

vi.mock('../src/lib/cashMemoPdf', () => ({
  invoiceToPdfBlob: vi.fn(async () => new Blob(['%PDF-1.7 mock'], { type: 'application/pdf' })),
  renderInvoiceCanvas: vi.fn(async () => ({
    width: 2,
    height: 2,
    toDataURL: () => `data:image/png;base64,${pngBase64}`,
    toBlob: (callback: (blob: Blob | null) => void) => {
      const bytes = Uint8Array.from(atob(pngBase64), (char) => char.charCodeAt(0));
      callback(new Blob([bytes], { type: 'image/png' }));
    }
  }))
}));

import { invoiceToPdfBlob } from '../src/lib/pdf';
import { invoiceToPngBlob } from '../src/lib/image';
import { shareFile } from '../src/lib/share';

const input = {} as RenderInput;

describe('invoice file export adapters', () => {
  it('returns the PDF cash-memo export as a PDF Blob', async () => {
    const blob = await invoiceToPdfBlob(input);
    expect(blob.type).toBe('application/pdf');
    expect((await blob.text()).startsWith('%PDF-')).toBe(true);
  });

  it('creates a PNG Blob from the rendered canvas', async () => {
    const blob = await invoiceToPngBlob(input);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(40);
  });

  it('distinguishes cancellation from successful sharing', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    vi.stubGlobal('navigator', { canShare: () => true, share });
    const result = await shareFile(new Blob(['invoice'], { type: 'application/pdf' }), 'invoice.pdf', 'Invoice');
    expect(result).toBe('cancelled');
    expect(share).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
