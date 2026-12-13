import { jsPDF } from 'jspdf';
import { renderInvoiceCanvas, type RenderInput } from './invoiceRender';

// Generate a print-quality PDF of the invoice using the configured template.
export async function invoiceToPdfBlob(input: RenderInput): Promise<Blob> {
  const canvas = await renderInvoiceCanvas(input);
  const imgData = canvas.toDataURL('image/png');
  const pageW = canvas.width / 2; // RENDER_SCALE = 2
  const pageH = canvas.height / 2;
  const orientation = pageW >= pageH ? 'landscape' : 'portrait';

  const pdf = new jsPDF({ orientation, unit: 'pt', format: [pageW, pageH] });
  pdf.addImage(imgData, 'PNG', 0, 0, pageW, pageH);
  return pdf.output('blob');
}
