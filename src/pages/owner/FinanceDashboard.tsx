import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button, Card, EmptyState } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { calculateMonthlyFinance, type FinanceInvoice } from '../../lib/finance';
import { currentISTDateKey, currentISTMonthKey, daysInMonth, formatDateKey, formatMonthKey, isValidMonthKey, istDateKey, weekdayOfDateKey } from '../../lib/financeDates';
import { setInvoicePaymentChecklist } from '../../lib/dbHelpers';

function money(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const cents = paise % 100;
  return `₹${rupees.toLocaleString('en-IN')}.${String(cents).padStart(2, '0')}`;
}

export default function FinanceDashboard() {
  const toast = useToast();
  const [month, setMonth] = useState(currentISTMonthKey());
  const [view, setView] = useState<'mtd' | 'month' | 'calendar'>('mtd');
  const [calendarMode, setCalendarMode] = useState<'activity' | 'payments'>('activity');
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get('view');
  const requestedCalendar = searchParams.get('calendar') === 'payments' ? 'payments' : 'activity';
  useEffect(() => {
    if (requestedView === 'mtd' || requestedView === 'month' || requestedView === 'calendar') setView(requestedView);
    setCalendarMode(requestedCalendar);
  }, [requestedView, requestedCalendar]);
  const [selectedDate, setSelectedDate] = useState(currentISTDateKey());
  const [pendingInvoiceId, setPendingInvoiceId] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const records = useLiveQuery(async () => Promise.all([
    db.invoices.toArray(), db.payments.toArray(), db.parties.toArray()
  ]), [], undefined);

  const summary = useMemo(() => records ? calculateMonthlyFinance({
    month, invoices: records[0], payments: records[1], parties: records[2], now
  }) : null, [records, month, now]);
  const currentMonth = currentISTMonthKey(now);
  const dateToday = currentISTDateKey(now);
  const monthDays = daysInMonth(month);
  const firstWeekday = weekdayOfDateKey(`${month}-01`);
  const isCurrentMonth = month === currentMonth;
  const isOlderMonth = month < currentMonth;
  const periodEnd = view === 'mtd' && isCurrentMonth ? dateToday : `${month}-${String(monthDays).padStart(2, '0')}`;
  const shownDays = summary?.days.filter((day) => view !== 'mtd' || !isCurrentMonth || day.date <= dateToday) ?? [];
  const viewBilled = shownDays.reduce((sum, day) => sum + day.billed, 0);
  const viewReceived = shownDays.reduce((sum, day) => sum + day.received, 0);
  const viewOutstanding = summary?.invoices.filter((invoice) => invoice.invoiceDate <= periodEnd).reduce((sum, invoice) => sum + invoice.balance, 0) ?? 0;
  const selectedDay = summary?.days.find((day) => day.date === selectedDate);
  const partyBreakdown = useMemo(() => {
    if (!summary || !records) return [];
    const partiesById = new Map(records[2].filter((party) => party.id != null).map((party) => [party.id!, party]));
    const invoicesById = new Map(records[0].filter((invoice) => invoice.id != null).map((invoice) => [invoice.id!, invoice]));
    const buckets = new Map<number, { partyId: number; partyName: string; partyType: 'resort' | 'client'; billed: number; received: number; outstandingIssued: number }>();
    const bucketFor = (partyId: number) => {
      let bucket = buckets.get(partyId);
      if (!bucket) {
        const party = partiesById.get(partyId);
        bucket = { partyId, partyName: party?.name ?? 'Unknown party', partyType: party?.type ?? 'client', billed: 0, received: 0, outstandingIssued: 0 };
        buckets.set(partyId, bucket);
      }
      return bucket;
    };
    for (const invoice of summary.invoices) {
      if (invoice.invoiceDate > periodEnd) continue;
      const bucket = bucketFor(invoice.partyId);
      bucket.billed += invoice.grandTotal;
      bucket.outstandingIssued += invoice.balance;
    }
    for (const payment of summary.payments) {
      if (payment.receivedDate > periodEnd) continue;
      const invoice = invoicesById.get(payment.invoiceId);
      if (invoice) bucketFor(invoice.partyId).received += payment.amount;
    }
    return Array.from(buckets.values()).sort((a, b) => a.partyName.localeCompare(b.partyName));
  }, [summary, records, periodEnd]);

  const selectView = (next: 'mtd' | 'month' | 'calendar') => {
    setView(next);
    const params = new URLSearchParams(searchParams);
    params.set('view', next);
    if (next !== 'calendar') params.delete('calendar');
    else params.set('calendar', calendarMode);
    setSearchParams(params, { replace: true });
  };

  const selectCalendarMode = (next: 'activity' | 'payments') => {
    setCalendarMode(next);
    const params = new URLSearchParams(searchParams);
    params.set('view', 'calendar');
    if (next === 'payments') params.set('calendar', 'payments');
    else params.delete('calendar');
    setSearchParams(params, { replace: true });
  };

  const changeMonth = (delta: number) => {
    const [year, m] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, m - 1 + delta, 1));
    const next = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next <= currentMonth && isValidMonthKey(next)) {
      setMonth(next);
      const maxDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      setSelectedDate(`${next}-${String(Math.min(Number(currentISTDateKey(now).slice(-2)), maxDay)).padStart(2, '0')}`);
    }
  };

  const togglePaymentChecklist = async (invoice: FinanceInvoice, checked: boolean) => {
    if (!checked && invoice.checklistPaid && !window.confirm(
      `Uncheck payment received for invoice ${invoice.invoiceNumber}? Its checklist payment will be reversed.`
    )) return;
    setPendingInvoiceId(invoice.id!);
    try {
      await setInvoicePaymentChecklist(invoice.id!, checked);
      toast.show(checked ? 'Invoice marked paid. Receipt recorded for today.' : 'Checklist receipt reversed; the invoice balance is restored.', 'success');
    } catch {
      toast.show('Could not update the payment checklist. Refresh and try again.', 'error');
    } finally {
      setPendingInvoiceId(null);
    }
  };

  return (
    <div className="page finance-page">
      <div className="page-header">
        <Link to="/owner" className="back-link">← Owner</Link>
        <h1>Financial Dashboard</h1>
        <p className="muted">Tick “Payment received” only after collecting the invoice amount. Unchecked invoices remain unpaid. Receipt dates use IST.</p>
      </div>

      <Card className="finance-month-picker">
        <Button variant="secondary" aria-label="Previous month" onClick={() => changeMonth(-1)}>← Previous</Button>
        <strong>{formatMonthKey(month)}</strong>
        <Button variant="secondary" aria-label="Next month" disabled={month >= currentMonth} onClick={() => changeMonth(1)}>Next →</Button>
      </Card>
      <div className="finance-tabs" role="tablist" aria-label="Financial period">
        {([['mtd', 'Month to date'], ['month', 'Entire month'], ['calendar', 'Calendar']] as const).map(([key, label]) =>
          <button key={key} role="tab" aria-selected={view === key} className={view === key ? 'active' : ''} onClick={() => selectView(key)}>{label}</button>
        )}
      </div>

      {!summary ? <Card><p>Loading financial records…</p></Card> : <>
        <div className="finance-kpis">
          <Card><span>Billed {view === 'mtd' && isCurrentMonth ? 'month to date' : 'this month'}</span><strong>{money(viewBilled)}</strong><small>Confirmed invoices issued through {formatDateKey(periodEnd)}</small></Card>
          <Card><span>Cash received</span><strong>{money(viewReceived)}</strong><small>Recorded payment receipts through {formatDateKey(periodEnd)}</small></Card>
          <Card><span>Outstanding — invoices issued in period</span><strong>{money(viewOutstanding)}</strong><small>Unpaid and partial balances on invoices issued through this period</small></Card>
          <Card><span>Total outstanding — all periods</span><strong>{money(summary.outstandingAll)}</strong><small>Confirmed invoices across the full history</small></Card>
        </div>

        {view === 'calendar' && <Card className="finance-calendar-card">
          <h2>{formatMonthKey(month)} {calendarMode === 'payments' ? 'payments' : 'activity'}</h2>
          <div className="finance-calendar-switch">
            <button className={calendarMode === 'activity' ? 'active' : ''} onClick={() => selectCalendarMode('activity')}>Invoice & cash activity</button>
            <button className={calendarMode === 'payments' ? 'active' : ''} onClick={() => selectCalendarMode('payments')}>Payment calendar</button>
          </div>
          <div className="finance-calendar" role="grid" aria-label={`${formatMonthKey(month)} calendar`}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <div className="finance-weekday" key={day}>{day}</div>)}
            {Array.from({ length: firstWeekday }, (_, i) => <div className="finance-calendar-empty" key={`empty-${i}`} />)}
            {Array.from({ length: monthDays }, (_, i) => {
              const day = summary.days[i];
              const future = day.date > dateToday;
              return <button key={day.date} className={`finance-calendar-day ${selectedDate === day.date ? 'selected' : ''} ${future ? 'future' : ''}`} onClick={() => setSelectedDate(day.date)} aria-label={`${formatDateKey(day.date)}. Billed ${money(day.billed)}, received ${money(day.received)}`}>
                <span>{i + 1}</span>
                {calendarMode === 'activity' && <small>B {money(day.billed)}</small>}
                <small>R {money(day.received)}</small>
              </button>;
            })}
          </div>
          <p className="muted">{calendarMode === 'payments' ? 'Tap a date to see receipts recorded on that date.' : 'Tap a date to see invoices issued and payments received that day.'} Future dates are never counted as received revenue.</p>
        </Card>}

        {view !== 'calendar' && <Card className="finance-daily-card">
          <h2>Daily activity</h2>
          <div className="table-wrap"><table className="finance-table"><thead><tr><th>Date</th><th>Invoices billed</th><th>Payments received</th></tr></thead><tbody>
            {shownDays.map((day) => <tr key={day.date}><td>{formatDateKey(day.date)}</td><td>{money(day.billed)}</td><td>{money(day.received)}</td></tr>)}
          </tbody></table></div>
          {shownDays.length === 0 && <EmptyState message="No activity in this period yet." />}
        </Card>}

        <Card className="finance-breakdown">
          <h2>Resort & client breakdown</h2>
          {partyBreakdown.length === 0 ? <EmptyState message="No confirmed invoices have been issued in this period." /> : <div className="table-wrap"><table className="finance-table"><thead><tr><th>Resort / client</th><th>Type</th><th>Billed</th><th>Received</th><th>Outstanding issued</th></tr></thead><tbody>
            {partyBreakdown.map((party) => <tr key={party.partyId}><td>{party.partyName}</td><td>{party.partyType === 'resort' ? 'Resort' : 'Client'}</td><td>{money(party.billed)}</td><td>{money(party.received)}</td><td>{money(party.outstandingIssued)}</td></tr>)}
          </tbody></table></div>}
        </Card>

        <Card className="finance-history">
          <h2>{view === 'calendar' ? calendarMode === 'payments' ? `Payments received · ${formatDateKey(selectedDate)}` : `Invoice history · ${formatDateKey(selectedDate)}` : 'Invoice & payment history'}</h2>
          <p className="muted">{view === 'calendar' && calendarMode === 'payments' ? 'Receipts are grouped by their actual receipt date.' : 'Use the checkbox only after payment is received. Checking records the remaining invoice balance as received today; unchecking reverses the checklist entry. Invoice details stay unchanged.'}</p>
          {(view !== 'calendar' || calendarMode === 'activity') && (() => {
            const invoices = view === 'calendar' ? (selectedDay?.invoices ?? []) : summary.invoices.filter((invoice) => view !== 'mtd' || !isCurrentMonth || invoice.invoiceDate <= dateToday);
            return invoices.length === 0 ? <EmptyState message="No confirmed invoices for this selection." /> : <div className="finance-invoice-list">{invoices.map((invoice) => <div key={invoice.id} className="finance-invoice-row">
              <div className="finance-invoice-main"><strong>{invoice.invoiceNumber}</strong><span>{invoice.partyName} · {formatDateKey(invoice.invoiceDate)}</span></div>
              <div className="finance-invoice-money"><strong>{money(invoice.grandTotal)}</strong><span>Paid {money(invoice.paid)} · Balance {money(invoice.balance)}</span><span className={`finance-status ${invoice.paymentState}`}>{invoice.paymentState}</span></div>
              <label className="finance-payment-check">
                <input
                  type="checkbox"
                  checked={invoice.balance === 0}
                  disabled={pendingInvoiceId === invoice.id || (invoice.balance === 0 && !invoice.checklistPaid)}
                  onChange={(event) => togglePaymentChecklist(invoice, event.target.checked)}
                  aria-label={`Payment received for invoice ${invoice.invoiceNumber}`}
                />
                <span>Payment received</span>
              </label>
              {invoice.balance === 0 && invoice.hasLegacyPayments && !invoice.checklistPaid && <small className="finance-legacy-note">Paid in older records; preserved and not editable by this checklist.</small>}
              {invoice.paymentState === 'partial' && <small className="finance-legacy-note">A prior partial receipt is recorded. Tick when the remaining balance is received.</small>}
            </div>)}</div>;
          })()}
          {view === 'calendar' && <section className="finance-calendar-payments">
            <h3>Payments received · {formatDateKey(selectedDate)}</h3>
            {(() => {
              const dailyReceipts = summary.payments.filter((payment) => payment.receivedDate === selectedDate);
              return dailyReceipts.length === 0 ? <EmptyState message="No receipts recorded on this date." /> : <div className="table-wrap"><table className="finance-table"><thead><tr><th>Invoice</th><th>Resort / client</th><th>Received</th></tr></thead><tbody>
                {dailyReceipts.map((payment) => { const invoice = records?.[0].find((entry) => entry.id === payment.invoiceId); const party = records?.[2].find((entry) => entry.id === invoice?.partyId); return <tr key={payment.id}><td>{invoice?.invoiceNumber ?? '—'}</td><td>{party?.name ?? '—'}</td><td>{money(payment.amount)}</td></tr>; })}
              </tbody></table></div>;
            })()}
          </section>}
        </Card>
        <Card className="finance-receipt-history">
          <h2>Payments received in {formatMonthKey(month)}</h2>
          {summary.payments.length === 0 ? <EmptyState message="No payments recorded for this month." /> : <div className="table-wrap"><table className="finance-table"><thead><tr><th>Receipt date</th><th>Invoice</th><th>Party</th><th>Amount received</th></tr></thead><tbody>
            {summary.payments.map((payment) => { const invoice = records?.[0].find((entry) => entry.id === payment.invoiceId); const party = records?.[2].find((entry) => entry.id === invoice?.partyId); return <tr key={payment.id}><td>{formatDateKey(payment.receivedDate)}</td><td>{invoice?.invoiceNumber ?? '—'}</td><td>{party?.name ?? '—'}</td><td>{money(payment.amount)}</td></tr>; })}
          </tbody></table></div>}
          {summary.reversedPayments.length > 0 && <div className="finance-reversals">
            <h3>Reversed checklist receipts (not included in totals)</h3>
            <div className="table-wrap"><table className="finance-table"><thead><tr><th>Reversed date</th><th>Invoice</th><th>Party</th><th>Amount reversed</th></tr></thead><tbody>
              {summary.reversedPayments.map((payment) => { const invoice = records?.[0].find((entry) => entry.id === payment.invoiceId); const party = records?.[2].find((entry) => entry.id === invoice?.partyId); return <tr key={payment.id}><td>{formatDateKey(istDateKey(payment.reversedAt!))}</td><td>{invoice?.invoiceNumber ?? '—'}</td><td>{party?.name ?? '—'}</td><td>{money(payment.amount)}</td></tr>; })}
            </tbody></table></div>
          </div>}
        </Card>
        <p className="finance-footnote">{isOlderMonth ? `Historical month: ${formatMonthKey(month)}.` : view === 'mtd' ? `Month-to-date through ${formatDateKey(dateToday)}.` : 'Future dates are not treated as received revenue.'} All totals are integer-paise sums; no unpaid invoice value is counted as cash received.</p>
      </>}
    </div>
  );
}
