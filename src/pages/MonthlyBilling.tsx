import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, Card, EmptyState, Spinner } from '../components/ui';
import { createMonthlyBill, currentISTMonth, getMonthlyBill, monthlyBillPdfBlob } from '../lib/monthlyBill';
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
        <p className="hint">Each sheet snapshots the resort's rates and invoice quantities. Create multiple sheets when needed.</p>
        <Button full large disabled={busy || !month} onClick={create}>Create Monthly Sheet</Button>
      </section>

      <section className="section">
        <h2 className="section-title">Saved sheets · {party.name}</h2>
        {bills.length === 0 ? <EmptyState message="No monthly sheets saved yet." /> : (
          <div className="card-list">
            {bills.map((bill) => (
              <Card key={bill.id} className={selectedId === bill.id ? 'monthly-card selected' : 'monthly-card'} onClick={() => setSelectedId(bill.id!)}>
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
          <div className="monthly-table-wrap">
            <table className="monthly-table">
              <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
              <tbody>{selected.items.map((line) => <tr key={line.id}><td>{line.description}</td><td>{line.totalQuantity}</td><td>{formatINR(line.rate)}</td><td>{formatINR(line.amount)}</td></tr>)}</tbody>
              <tfoot><tr><th>Total</th><th>{selected.items.reduce((sum, line) => sum + line.totalQuantity, 0)}</th><th></th><th>{formatINR(selected.bill.totalAmount)}</th></tr></tfoot>
            </table>
          </div>
          <Button full large disabled={busy} onClick={() => share(selected.bill.id!, selected.bill.month)}>Share / Download PDF</Button>
        </section>
      )}
    </div>
  );
}
