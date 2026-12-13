import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, Spinner } from '../components/ui';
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

  const invoice = useLiveQuery(() => (id ? db.invoices.get(invId) : undefined), [id]);
  const rawLines = useLiveQuery(
    () => (id ? db.invoiceItems.where('invoiceId').equals(invId).toArray() : []),
    [id]
  );
  const party = useLiveQuery(
    () => (invoice ? db.parties.get(invoice.partyId) : undefined),
    [invoice]
  );
  const business = useLiveQuery(() => db.business.get('business'), []);
  const template = useLiveQuery(() => db.templates.get('default'), []);

  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const input: RenderInput | null =
    invoice && rawLines && party && business && template
      ? {
          template,
          business,
          party,
          invoice,
          lines: [...rawLines].sort((a, b) => a.sequence - b.sequence)
        }
      : null;

  useEffect(() => {
    let cancelled = false;
    if (input) {
      renderInvoiceCanvas(input)
        .then((c) => {
          if (!cancelled) setPreview(c.toDataURL('image/png'));
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [input]);

  if (invoice === undefined || !input) return <Spinner label="Loading invoice…" />;

  const ist = formatIST(invoice.invoiceTime);

  const share = async (kind: 'pdf' | 'image') => {
    if (!input) return;
    setBusy(true);
    try {
      const blob = kind === 'pdf' ? await invoiceToPdfBlob(input) : await invoiceToPngBlob(input);
      const filename = `Invoice_${invoice.invoiceNumber}.${kind === 'pdf' ? 'pdf' : 'png'}`;
      const text = `Invoice ${invoice.invoiceNumber} - ${party?.name}`;
      const result = await shareFile(blob, filename, text);
      if (result === 'downloaded') {
        toast.show('File downloaded. You can share it from your device.', 'info');
      } else if (result === 'cancelled') {
        toast.show('Sharing cancelled. The invoice was not sent.', 'info');
      } else {
        toast.show('Opened share sheet. Choose WhatsApp to send.', 'success');
      }
    } catch {
      toast.show('Unable to generate the file. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to={`/party/${invoice.partyId}`} className="back-link">
          ← Back
        </Link>
        <h1>Invoice #{invoice.invoiceNumber}</h1>
        <p className="muted">
          {party?.name} · {ist.date} {ist.time}
        </p>
        {invoice.status === 'cancelled' && <p className="warning-text">Cancelled</p>}
      </div>

      {preview && (
        <div className="invoice-preview">
          <img src={preview} alt={`Invoice ${invoice.invoiceNumber}`} />
        </div>
      )}

      <div className="invoice-meta">
        <div>
          <span className="muted">Total Pieces</span>
          <strong>{invoice.totalQuantity}</strong>
        </div>
        <div>
          <span className="muted">Grand Total</span>
          <strong>{formatINR(invoice.grandTotal)}</strong>
        </div>
      </div>

      <div className="sticky-actions stack">
        <Button full large disabled={busy} onClick={() => share('pdf')}>
          Share as PDF
        </Button>
        <Button full large disabled={busy} onClick={() => share('image')}>
          Share as Image
        </Button>
      </div>
    </div>
  );
}
