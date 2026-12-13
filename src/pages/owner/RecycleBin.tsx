import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import type { Invoice } from '../../db/types';
import { Button, Card, EmptyState, Field, Modal } from '../../components/ui';
import { formatINR } from '../../lib/money';
import { formatDateKey, istDateKey } from '../../lib/financeDates';
import { InvalidDeletePinError, permanentlyDeleteInvoiceWithPin, restoreInvoiceWithPin } from '../../lib/dbHelpers';
import { useToast } from '../../context/ToastContext';

export default function RecycleBin() {
  const toast = useToast();
  const [selected, setSelected] = useState<{ invoice: Invoice; action: 'restore' | 'delete' } | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const records = useLiveQuery(async () => Promise.all([
    db.invoices.toArray(), db.parties.toArray(), db.payments.toArray()
  ]), [], undefined);
  const deletedInvoices = useMemo(() => records?.[0]
    .filter((invoice) => invoice.deletedAt != null)
    .sort((a, b) => b.deletedAt! - a.deletedAt!) ?? [], [records]);
  const partiesById = useMemo(() => new Map(records?.[1].map((party) => [party.id!, party.name]) ?? []), [records]);
  const paymentCounts = useMemo(() => {
    const counts = new Map<number, number>();
    records?.[2].forEach((payment) => counts.set(payment.invoiceId, (counts.get(payment.invoiceId) ?? 0) + 1));
    return counts;
  }, [records]);

  const close = () => {
    if (busy) return;
    setSelected(null);
    setPin('');
  };

  const submit = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      if (selected.action === 'restore') {
        await restoreInvoiceWithPin(selected.invoice.id!, pin);
        toast.show(`Invoice #${selected.invoice.invoiceNumber} restored.`, 'success');
      } else {
        await permanentlyDeleteInvoiceWithPin(selected.invoice.id!, pin);
        toast.show(`Invoice #${selected.invoice.invoiceNumber} permanently deleted.`, 'success');
      }
      setSelected(null);
      setPin('');
    } catch (error) {
      if (error instanceof InvalidDeletePinError) {
        toast.show('Incorrect owner PIN. No changes were made.', 'error');
        setPin('');
      } else {
        toast.show('Could not update this recycle-bin entry. Please try again.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page recycle-bin-page">
      <div className="page-header">
        <Link to="/" className="back-link">← Home</Link>
        <h1>Recycle bin</h1>
        <p className="muted">Deleted invoices are kept here with their item snapshots and payment history until permanently removed.</p>
      </div>
      {records === undefined ? <Card><p>Loading deleted invoices…</p></Card> : deletedInvoices.length === 0 ? <Card><EmptyState message="The recycle bin is empty." /></Card> : (
        <div className="recycle-bin-list">
          {deletedInvoices.map((invoice) => <Card key={invoice.id} className="recycle-bin-entry">
            <div className="card-row">
              <strong className="card-main">Invoice #{invoice.invoiceNumber}</strong>
              <span className="recycle-bin-total">{formatINR(invoice.grandTotal)}</span>
            </div>
            <p>{partiesById.get(invoice.partyId) ?? 'Unknown party'} · {formatDateKey(istDateKey(invoice.invoiceTime))}</p>
            <small>Moved to recycle bin {formatDateKey(istDateKey(invoice.deletedAt!))} · {paymentCounts.get(invoice.id!) ?? 0} payment record(s) retained</small>
            <div className="recycle-bin-actions">
              <Button variant="secondary" onClick={() => { setSelected({ invoice, action: 'restore' }); setPin(''); }}>Restore invoice</Button>
              <Button variant="danger" onClick={() => { setSelected({ invoice, action: 'delete' }); setPin(''); }}>Delete permanently</Button>
            </div>
          </Card>)}
        </div>
      )}
      {selected && <Modal
        title={selected.action === 'restore' ? 'Restore invoice' : 'Permanently delete invoice'}
        onClose={close}
        footer={<div className="form-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          <Button variant={selected.action === 'delete' ? 'danger' : 'primary'} disabled={busy || !pin} onClick={submit}>{busy ? 'Saving…' : selected.action === 'restore' ? 'Restore invoice' : 'Delete permanently'}</Button>
        </div>}
      >
        <div className={selected.action === 'delete' ? 'warning-box' : ''}>
          {selected.action === 'restore'
            ? `Restore invoice #${selected.invoice.invoiceNumber}? Its preserved financial and payment history will be included again.`
            : `Permanently delete invoice #${selected.invoice.invoiceNumber}, its item snapshots, and payment records? This cannot be undone.`}
        </div>
        <Field label="Owner PIN" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(event) => setPin(event.target.value)} placeholder="Enter owner PIN" />
      </Modal>}
    </div>
  );
}
