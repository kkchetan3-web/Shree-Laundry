import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Card, EmptyState } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { calculateAllInvoiceFinances, type FinanceInvoice } from '../../lib/finance';
import { formatDateKey } from '../../lib/financeDates';
import { formatINR } from '../../lib/money';
import { setInvoicePaymentChecklist } from '../../lib/dbHelpers';

type Filter = 'pending' | 'paid' | 'all';

export default function PaymentConfirmation() {
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('pending');
  const [pendingId, setPendingId] = useState<number | null>(null);
  const records = useLiveQuery(async () => Promise.all([
    db.invoices.toArray(), db.payments.toArray(), db.parties.toArray()
  ]), [], undefined);
  const invoices = useMemo(() => records ? calculateAllInvoiceFinances({
    invoices: records[0], payments: records[1], parties: records[2]
  }).sort((a, b) => b.invoiceTime - a.invoiceTime) : [], [records]);
  const visible = invoices.filter((invoice) => {
    if (filter === 'pending') return invoice.balance > 0;
    if (filter === 'paid') return invoice.balance === 0;
    return true;
  });

  const toggle = async (invoice: FinanceInvoice, checked: boolean) => {
    if (!checked && invoice.checklistPaid && !window.confirm(
      `Uncheck payment received for invoice ${invoice.invoiceNumber}? The checklist receipt will be reversed.`
    )) return;
    setPendingId(invoice.id!);
    try {
      await setInvoicePaymentChecklist(invoice.id!, checked);
      toast.show(checked ? 'Invoice marked paid; receipt recorded today.' : 'Checklist receipt reversed; balance restored.', 'success');
    } catch {
      toast.show('Could not update this payment confirmation. Please try again.', 'error');
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className="page finance-page">
      <div className="page-header">
        <Link to="/" className="back-link">← Home</Link>
        <h1>Payment confirmation</h1>
        <p className="muted">Tick an invoice only after its payment has been received. A tick records the remaining balance as received today (IST).</p>
      </div>
      <div className="finance-tabs payment-filters" role="tablist" aria-label="Invoice payment status">
        {([['pending', 'Pending'], ['paid', 'Paid'], ['all', 'All invoices']] as const).map(([key, label]) =>
          <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{label}</button>
        )}
      </div>
      <div className="payment-checklist-count">
        <span>{filter === 'pending' ? 'Invoices awaiting payment' : filter === 'paid' ? 'Invoices marked paid' : 'Confirmed invoices'}</span>
        <strong>{visible.length}</strong>
      </div>
      {records === undefined ? <Card><p>Loading invoices…</p></Card> : visible.length === 0 ? <Card><EmptyState message={filter === 'pending' ? 'No unpaid invoices.' : 'No invoices in this list.'} /></Card> : (
        <div className="finance-invoice-list payment-checklist-list">
          {visible.map((invoice) => <Card key={invoice.id} className="finance-invoice-row payment-checklist-row">
            <div className="finance-invoice-main">
              <strong>#{invoice.invoiceNumber}</strong>
              <span>{invoice.partyName} · {formatDateKey(invoice.invoiceDate)}</span>
            </div>
            <div className="finance-invoice-money">
              <strong>{formatINR(invoice.grandTotal)}</strong>
              <span>Paid {formatINR(invoice.paid)} · Pending {formatINR(invoice.balance)}</span>
              <span className={`finance-status ${invoice.paymentState}`}>{invoice.paymentState}</span>
            </div>
            <label className="finance-payment-check">
              <input
                type="checkbox"
                checked={invoice.balance === 0}
                disabled={pendingId === invoice.id || (invoice.balance === 0 && !invoice.checklistPaid)}
                onChange={(event) => toggle(invoice, event.target.checked)}
                aria-label={`Payment received for invoice ${invoice.invoiceNumber} from ${invoice.partyName}`}
              />
              <span>Payment received</span>
            </label>
            {invoice.balance === 0 && invoice.hasLegacyPayments && !invoice.checklistPaid && <small className="finance-legacy-note">Previously paid receipt preserved; this legacy status cannot be unchecked here.</small>}
            {invoice.paymentState === 'partial' && <small className="finance-legacy-note">A prior partial receipt is recorded; tick when the remaining balance is received.</small>}
          </Card>)}
        </div>
      )}
      <p className="finance-footnote">Payments recorded here update the financial summaries and calendars automatically. No invoice details are changed.</p>
    </div>
  );
}
