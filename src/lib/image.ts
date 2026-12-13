import { renderInvoiceCanvas, type RenderInput } from './invoiceRender';

// Generate a high-resolution PNG image of the invoice (great for WhatsApp).
export async function invoiceToPngBlob(input: RenderInput): Promise<Blob> {
  const canvas = await renderInvoiceCanvas(input);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('IMAGE_GENERATION_FAILED'));
    }, 'image/png');
  });
}
