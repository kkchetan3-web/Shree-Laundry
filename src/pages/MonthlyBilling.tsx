import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, Card, EmptyState, Modal, Spinner } from '../components/ui';
import { createMonthlyBill, currentISTMonth, deleteMonthlyBill, getMonthlyBill, monthlyBillPdfBlob } from '../lib/monthlyBill';
import { formatINR } from '../lib/money';
import { shareFile } from '../lib/share';
import { useToast } from '../context/ToastContext';

export default function MonthlyBilling() {
  const { id } = useParams();
  const partyId = Number(id);
  const toast = useToast();
  const party = useLiveQuery(() => db.parties.get(partyId), [partyId]);
  const bills = useLiveQuery(
    () => db.monthlyBills.where('partyId').equals(partyId).reverse().toArray(),
    [partyId]
  ) ?? [];
  const [month, setMonth] = useState(currentISTMonth());
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selected = useLiveQuery(() => selectedId ? getMonthlyBill(selectedId) : undefined, [selectedId]);

  if (party === undefined) return <Spinner label="Loading resort billing…" />;
  if (!party || party.type !== 'resort') {
    return <div className="page"><EmptyState message="Monthly sheets are available for resorts only." /><Link className="back-link" to="/">← Home</Link></div>;
  }

  const create = async () => {
    setBusy(true);
    try {
      const billId = await createMonthlyBill(partyId, month);
      setSelectedId(billId);
      toast.show('Monthly sheet saved. You can create additional sheets for this month.', 'success');
    } catch (error) {
      toast.show(error instanceof Error && error.message === 'NO_CONFIRMED_INVOICES'
        ? 'No confirmed invoices were found for that month.'
        : 'Could not create the monthly sheet. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeSheet = async () => {
    if (!selected?.bill.id) return;
    setBusy(true);
    try {
      const removedMonth = selected.bill.month;
      await deleteMonthlyBill(selected.bill.id);
      setMonth(removedMonth);
      setSelectedId(null);
      setDeleteOpen(false);
      toast.show('Monthly sheet deleted. Create a new sheet to regenerate it from invoices.', 'success');
    } catch {
      toast.show('Unable to delete the monthly sheet.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const share = async (billId: number, fileMonth: string) => {
    setBusy(true);
    try {
      const blob = await monthlyBillPdfBlob(billId);
      const result = await shareFile(blob, `Monthly_Bill_${party.name.replace(/[^a-z0-9-]/gi, '_')}_${fileMonth}.pdf`, `Monthly bill for ${party.name} · ${fileMonth}`);
      toast.show(result === 'cancelled' ? 'Sharing cancelled.' : result === 'downloaded' ? 'Monthly sheet downloaded.' : 'Opened share sheet.', result === 'cancelled' ? 'info' : 'success');
    } catch {
      toast.show('Unable to prepare the monthly PDF.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadEditableWord = async (billId: number, fileMonth: string) => {
    setBusy(true);
    try {
      const { monthlyBillDocxBlob } = await import('../lib/monthlyBillDocx');
      const blob = await monthlyBillDocxBlob(billId);
      const safePartyName = party.name.replace(/[^a-z0-9-]/gi, '_');
      const result = await shareFile(blob, `Monthly_Bill_${safePartyName}_${fileMonth}_editable.docx`, `Editable monthly bill for ${party.name} · ${fileMonth}`);
      if (result === 'cancelled') toast.show('Sharing cancelled.', 'info');
      else toast.show(result === 'downloaded'
        ? 'Editable Word file downloaded. Open it in Word to edit, then export it as PDF before sending.'
        : 'Editable Word file shared. Open it in Word to edit, then export it as PDF before sending.', 'success');
    } catch {
      toast.show('Unable to prepare the editable Word document.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to={`/party/${partyId}`} className="back-link">← {party.name}</Link>
        <h1>Monthly Billing</h1>
        <p className="muted">Confirmed invoice quantities grouped by day and item.</p>
      </div>

      <section className="monthly-create panel">
        <label className="field">
          <span className="field-label">Billing month</span>
          <input className="field-input" type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
        </label>
        <p className="hint">Each sheet snapshots confirmed invoice quantities and resort rates. To reflect changed or deleted invoices, delete the saved sheet and regenerate it. Multiple sheets are allowed.</p>
        <Button full large disabled={busy || !month} onClick={create}>Create Monthly Sheet</Button>
      </section>

      <section className="section">
        <h2 className="section-title">Saved sheets · {party.name}</h2>
        {bills.length === 0 ? <EmptyState message="No monthly sheets saved yet." /> : (
          <div className="card-list">
            {bills.map((bill) => (
              <Card key={bill.id} className={selectedId === bill.id ? 'monthly-card selected' : 'monthly-card'} onClick={() => { setSelectedId(bill.id!); setMonth(bill.month); }}>
                <div className="card-row"><strong className="card-main">{bill.month}</strong><span className="card-sub">{new Date(bill.createdAt).toLocaleDateString('en-IN')}</span></div>
                <div className="card-row"><span className="card-sub">Sheet #{bill.id}</span><span className="card-amount">{formatINR(bill.totalAmount)}</span></div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <section className="section monthly-detail">
          <div className="section-title-row"><h2 className="section-title">Sheet details · {selected.bill.month}</h2></div>
          <div className="monthly-table-wrap monthly-grid-wrap">
            <table className="monthly-table monthly-grid">
              <thead><tr><th>SN</th><th>Description</th>{Array.from({ length: 31 }, (_, day) => <th key={day}>{day + 1}</th>)}<th>TOTAL</th><th>RATE</th><th>AMOUNT</th></tr></thead>
              <tbody>{selected.items.map((line, index) => <tr key={line.id}><td>{line.rowNumber ?? index + 1}</td><td>{line.description}</td>{Array.from({ length: 31 }, (_, day) => <td key={day}>{line.dailyQuantities[day] || ''}</td>)}<td>{line.totalQuantity}</td><td>{formatINR(line.rate)}</td><td>{formatINR(line.amount)}</td></tr>)}</tbody>
              <tfoot><tr><th colSpan={33}>TOTAL</th><th>{selected.items.reduce((sum, line) => sum + line.totalQuantity, 0)}</th><th></th><th>{formatINR(selected.bill.totalAmount)}</th></tr></tfoot>
            </table>
          </div>
          <div className="monthly-sheet-actions">
            <Button full large disabled={busy} onClick={() => share(selected.bill.id!, selected.bill.month)}>Share / Download PDF</Button>
            <Button variant="secondary" disabled={busy} onClick={() => downloadEditableWord(selected.bill.id!, selected.bill.month)}>Editable Word (.docx)</Button>
            <Button variant="danger" disabled={busy} onClick={() => setDeleteOpen(true)}>Delete Sheet</Button>
          </div>
          <p className="hint">The Word copy is fully editable and uses two pages for larger day columns. Edit it in Word, then export that edited document as PDF before sending. The PDF button above exports the saved sheet as-is.</p>
        </section>
      )}

      {deleteOpen && selected && (
        <Modal
          title="Delete monthly sheet?"
          onClose={() => { if (!busy) setDeleteOpen(false); }}
          footer={(
            <div className="form-actions">
              <Button variant="secondary" disabled={busy} onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button variant="danger" disabled={busy} onClick={removeSheet}>{busy ? 'Deleting…' : 'Delete sheet'}</Button>
            </div>
          )}
        >
          <div className="warning-box">This removes saved sheet #{selected.bill.id} for {selected.bill.month}. Confirmed invoices remain unchanged. You can then regenerate a fresh sheet for this month.</div>
        </Modal>
      )}
    </div>
  );
}
