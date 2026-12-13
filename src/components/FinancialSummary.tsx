import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { calculateFinancialTotals } from '../lib/finance';
import { currentISTMonthKey, formatMonthKey } from '../lib/financeDates';
import { formatINR } from '../lib/money';

export default function FinancialSummary({ partyId }: { partyId?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const records = useLiveQuery(async () => Promise.all([
    db.invoices.toArray(),
    db.payments.toArray(),
    db.parties.toArray()
  ]), [], undefined);
  const month = currentISTMonthKey(now);
  const totals = useMemo(() => records ? calculateFinancialTotals({
    invoices: records[0], payments: records[1], parties: records[2], partyId, month, now
  }) : null, [records, partyId, month, now]);

  return (
    <section className={`financial-summary ${partyId == null ? 'financial-summary-overall' : 'financial-summary-party'}`} aria-label="Financial summary">
      <div className="financial-summary-heading">
        <h2>{partyId == null ? 'Business finances' : 'Account summary'}</h2>
        <span>{partyId == null ? 'All resorts & clients · all-time totals' : 'All-time totals'}</span>
      </div>
      <div className="financial-summary-primary">
        <div className="financial-summary-value received">
          <span>Received</span>
          <strong>{totals ? formatINR(totals.totalReceived) : '—'}</strong>
          <small>Money collected</small>
        </div>
        <div className="financial-summary-value pending">
          <span>Pending</span>
          <strong>{totals ? formatINR(totals.totalOutstanding) : '—'}</strong>
          <small>Still to be collected</small>
        </div>
      </div>
      <div className="financial-summary-month">
        <span className="financial-summary-month-label">{formatMonthKey(month)}</span>
        <span><b>Received this month</b><strong>{totals ? formatINR(totals.monthReceived) : '—'}</strong></span>
        <span><b>Pending from this month’s invoices</b><strong>{totals ? formatINR(totals.monthOutstanding) : '—'}</strong></span>
      </div>
    </section>
  );
}
