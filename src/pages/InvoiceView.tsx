import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, EmptyState, Field, Modal, Spinner } from '../components/ui';
import { invoiceToPdfBlob } from '../lib/pdf';
import { invoiceToPngBlob } from '../lib/image';
import { shareFile } from '../lib/share';
import { formatINR } from '../lib/money';
import { formatIST } from '../lib/time';
import { useToast } from '../context/ToastContext';
import { renderInvoiceCanvas, type RenderInput } from '../lib/invoiceRender';
import {
  deleteInvoiceWithPin,
  DuplicateInvoiceError,
  InvalidDeletePinError,
  InvalidInvoiceNumberError,
  InvalidInvoiceNumberPinError,
  updateInvoiceNumberWithPin
} from '../lib/dbHelpers';

export default function InvoiceView() {
  const { id } = useParams();
  const invId = Number(id);
  const navigate = useNavigate();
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
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePin, setDeletePin] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [numberEditOpen, setNumberEditOpen] = useState(false);
  const [editedNumber, setEditedNumber] = useState('');
  const [numberEditPin, setNumberEditPin] = useState('');
  const [savingNumber, setSavingNumber] = useState(false);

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
  if (invoice.deletedAt != null) return <div className="page"><div className="page-header"><h1>Invoice #{invoice.invoiceNumber} is in the recycle bin</h1><p className="muted">This invoice is hidden from normal billing and financial summaries until restored.</p></div><Link className="back-link" to="/owner/trash">Open recycle bin</Link><Link className="back-link" to="/">← Back to Home</Link></div>;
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

  const deleteInvoice = async () => {
    setDeleting(true);
    try {
      await deleteInvoiceWithPin(invId, deletePin);
      toast.show(`Invoice #${invoice.invoiceNumber} deleted.`, 'success');
      navigate(`/party/${invoice.partyId}`, { replace: true });
    } catch (error) {
      if (error instanceof InvalidDeletePinError) {
        toast.show('Incorrect owner PIN. Invoice was not deleted.', 'error');
        setDeletePin('');
      } else {
        toast.show('Unable to delete this invoice. It may already be removed.', 'error');
      }
    } finally {
      setDeleting(false);
    }
  };

  const saveInvoiceNumber = async () => {
    setSavingNumber(true);
    try {
      await updateInvoiceNumberWithPin(invId, editedNumber, numberEditPin);
      toast.show('Invoice number updated.', 'success');
      setNumberEditOpen(false);
      setEditedNumber('');
      setNumberEditPin('');
    } catch (error) {
      if (error instanceof InvalidInvoiceNumberPinError) {
        toast.show('Incorrect owner PIN. Invoice number was not changed.', 'error');
        setNumberEditPin('');
      } else if (error instanceof DuplicateInvoiceError) {
        toast.show('That invoice number is already used by this resort/client.', 'error');
      } else if (error instanceof InvalidInvoiceNumberError) {
        toast.show('Enter a valid invoice number.', 'error');
      } else {
        toast.show('Unable to update the invoice number. Please try again.', 'error');
      }
    } finally {
      setSavingNumber(false);
    }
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

      <div className="invoice-number-edit">
        <Button variant="secondary" full onClick={() => { setEditedNumber(invoice.invoiceNumber); setNumberEditPin(''); setNumberEditOpen(true); }}>Edit Invoice Number</Button>
        <p className="hint">Changing the number requires the owner PIN. The number must be unique for this resort/client.</p>
      </div>

      {numberEditOpen && <Modal
        title="Edit invoice number"
        onClose={() => { if (!savingNumber) { setNumberEditOpen(false); setEditedNumber(''); setNumberEditPin(''); } }}
        footer={<div className="form-actions">
          <Button variant="secondary" disabled={savingNumber} onClick={() => { setNumberEditOpen(false); setEditedNumber(''); setNumberEditPin(''); }}>Cancel</Button>
          <Button disabled={savingNumber || !editedNumber.trim() || !numberEditPin} onClick={saveInvoiceNumber}>{savingNumber ? 'Saving…' : 'Save number'}</Button>
        </div>}
      >
        <p>Enter the corrected invoice number for {party.name}. It can be reused by another resort/client, but not by another invoice for this same party.</p>
        <Field label="Invoice Number" value={editedNumber} onChange={(event) => setEditedNumber(event.target.value)} autoFocus />
        <Field label="Owner PIN" type="password" inputMode="numeric" autoComplete="current-password" value={numberEditPin} onChange={(event) => setNumberEditPin(event.target.value)} placeholder="Enter owner PIN" />
      </Modal>}

      <div className="invoice-delete-area">
        <Button variant="danger" full disabled={deleting} onClick={() => setDeleteOpen(true)}>Delete Invoice</Button>
        <p className="hint">The invoice will move to the recycle bin and can be restored later. Owner PIN required.</p>
      </div>

      {deleteOpen && (
        <Modal
          title="Confirm invoice deletion"
          onClose={() => { if (!deleting) { setDeleteOpen(false); setDeletePin(''); } }}
          footer={(
            <div className="form-actions">
              <Button variant="secondary" disabled={deleting} onClick={() => { setDeleteOpen(false); setDeletePin(''); }}>Cancel</Button>
              <Button variant="danger" disabled={deleting || !deletePin} onClick={deleteInvoice}>{deleting ? 'Moving…' : 'Move to recycle bin'}</Button>
            </div>
          )}
        >
          <div className="warning-box">Invoice #{invoice.invoiceNumber} and its payment history will be kept in the recycle bin, where it can be restored. Enter the owner PIN to continue.</div>
          <Field label="Owner PIN" type="password" inputMode="numeric" autoComplete="current-password" value={deletePin} onChange={(event) => setDeletePin(event.target.value)} placeholder="Enter owner PIN" />
        </Modal>
      )}

      <div className="sticky-actions stack invoice-actions">
        <Button full large disabled={busy} onClick={() => share('pdf')}>Share as PDF</Button>
        <Button full large variant="secondary" disabled={busy} onClick={() => share('image')}>Share as Image</Button>
      </div>
    </div>
  );
}
