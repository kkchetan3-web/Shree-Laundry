import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, EmptyState, Spinner } from '../components/ui';
import { invoiceToPdfBlob } from '../lib/pdf';
import { invoiceToPngBlob } from '../lib/image';
import { shareFile } from '../lib/share';
import { formatINR } from '../lib/money';
import { formatIST } from '../lib/time';
import { useToast } from '../context/ToastContext';
import { renderInvoiceCanvas, type RenderInput } from '../lib/invoiceRender';

export default function InvoiceView() {
  const { id } = useParams();
  const invId = Number(id);
  const toast = useToast();

  // Wrap the lookup so a completed "not found" query is distinguishable from
  // Dexie's initial loading state; a bad route can no longer spin forever.
  const invoiceResult = useLiveQuery(async () => ({ invoice: id ? await db.invoices.get(invId) : undefined }), [id, invId]);
  const invoice = invoiceResult?.invoice;
  const rawLines = useLiveQuery(
    () => (id ? db.invoiceItems.where('invoiceId').equals(invId).toArray() : []),
    [id, invId]
  );
  const partyResult = useLiveQuery(
    async () => ({ party: invoice ? await db.parties.get(invoice.partyId) : undefined }),
    [invoice?.partyId]
  );
  const party = partyResult?.party;
  const input: RenderInput | null = useMemo(() => {
    if (!invoice || !rawLines || !party) return null;
    return { party, invoice, lines: [...rawLines].sort((a, b) => a.sequence - b.sequence) };
  }, [invoice, rawLines, party]);

  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    if (input) {
      renderInvoiceCanvas(input)
        .then((canvas) => { if (!cancelled) setPreview(canvas.toDataURL('image/png')); })
        .catch(() => { if (!cancelled) setPreview(null); });
    }
    return () => { cancelled = true; };
  }, [input]);

  if (!invoiceResult) return <Spinner label="Loading invoice…" />;
  if (!invoice) return <div className="page"><EmptyState message="Invoice not found." /><Link className="back-link" to="/">← Back to Home</Link></div>;
  if (!partyResult || !rawLines) return <Spinner label="Loading invoice details…" />;
  if (!party) return <div className="page"><EmptyState message="The customer record for this invoice is missing." /><Link className="back-link" to="/">← Back to Home</Link></div>;
  if (!input) return <Spinner label="Preparing invoice…" />;

  const ist = formatIST(invoice.invoiceTime);
  const share = async (kind: 'pdf' | 'image') => {
    setBusy(true);
    try {
      const blob = kind === 'pdf' ? await invoiceToPdfBlob(input) : await invoiceToPngBlob(input);
      const filename = `Invoice_${invoice.invoiceNumber}.${kind === 'pdf' ? 'pdf' : 'png'}`;
      const result = await shareFile(blob, filename, `Invoice ${invoice.invoiceNumber} - ${party.name}`);
      if (result === 'downloaded') toast.show('File downloaded. You can share it from your device.', 'info');
      else if (result === 'cancelled') toast.show('Sharing cancelled. The invoice was not sent.', 'info');
      else toast.show('Opened share sheet. Choose WhatsApp to send.', 'success');
    } catch {
      toast.show('Unable to generate the file. Please try again.', 'error');
    } finally { setBusy(false); }
  };

  return (
    <div className="page invoice-page">
      <div className="page-header">
        <Link to={`/party/${invoice.partyId}`} className="back-link">← Back</Link>
        <h1>Invoice #{invoice.invoiceNumber}</h1>
        <p className="muted">{party.name} · {ist.date} {ist.time}</p>
        {invoice.status === 'cancelled' && <p className="warning-text">Cancelled</p>}
      </div>

      {preview ? <div className="invoice-preview"><img src={preview} alt={`Invoice ${invoice.invoiceNumber}`} /></div> : <div className="invoice-preview-placeholder">Preparing invoice preview…</div>}

      <div className="invoice-meta">
        <div><span className="muted">Total Pieces</span><strong>{invoice.totalQuantity}</strong></div>
        <div><span className="muted">Grand Total</span><strong>{formatINR(invoice.grandTotal)}</strong></div>
      </div>

      <div className="sticky-actions stack invoice-actions">
        <Button full large disabled={busy} onClick={() => share('pdf')}>Share as PDF</Button>
        <Button full large variant="secondary" disabled={busy} onClick={() => share('image')}>Share as Image</Button>
      </div>
    </div>
  );
}
