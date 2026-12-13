import { useMemo, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { getBillingRows, type DraftLine } from '../lib/dbHelpers';
import { Button, Card, Stepper, EmptyState, Spinner } from '../components/ui';
import { formatINR } from '../lib/money';
import { formatIST } from '../lib/time';
import { normalizeQuantity } from '../lib/quantity';
import FinancialSummary from '../components/FinancialSummary';

export default function PartyDetail() {
  const { id } = useParams();
  const partyId = Number(id);
  const navigate = useNavigate();

  const party = useLiveQuery(() => (id ? db.parties.get(Number(id)) : undefined), [id]);
  const rows = useLiveQuery(() => (id ? getBillingRows(Number(id)) : []), [id]) ?? [];
  const invoices = useLiveQuery(
    async () => id ? (await db.invoices.where('partyId').equals(Number(id)).reverse().toArray()).filter((invoice) => invoice.deletedAt == null) : [],
    [id]
  );

  const [qty, setQty] = useState<Record<number, number>>({});
  const setQ = (itemId: number, v: number) =>
    setQty((q) => ({ ...q, [itemId]: normalizeQuantity(v) }));

  const lines: DraftLine[] = useMemo(() => {
    const out: DraftLine[] = [];
    for (const r of rows) {
      const q = qty[r.item.id!] || 0;
      if (q > 0 && r.rate != null) {
        out.push({
          itemId: r.item.id!,
          description: r.item.description || '(blank item)',
          quantity: q,
          rate: r.rate
        });
      }
    }
    return out;
  }, [rows, qty]);

  const missingRate = useMemo(
    () => rows.filter((r) => (qty[r.item.id!] || 0) > 0 && r.rate == null),
    [rows, qty]
  );

  const totalQty = lines.reduce((s, l) => s + l.quantity, 0);
  const grandTotal = lines.reduce((s, l) => s + l.quantity * l.rate, 0);

  if (party === undefined) return <Spinner label="Loading…" />;
  if (!party)
    return (
      <div className="page">
        <EmptyState message="Resort/client not found." />
        <Link to="/" className="back-link">
          ← Back to Home
        </Link>
      </div>
    );

  const canCreate = totalQty > 0 && missingRate.length === 0;

  const goConfirm = () => {
    navigate(`/party/${partyId}/confirm`, {
      state: {
        partyId,
        lines,
        invoiceTime: Date.now(),
        totalQty,
        grandTotal
      }
    });
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/" className="back-link">
          ← Home
        </Link>
        <h1>{party.name}</h1>
        <p className="muted">
          {party.type === 'resort' ? 'Resort' : 'Client'}
          {party.contactPerson ? ' · ' + party.contactPerson : ''}
        </p>
      </div>

      <FinancialSummary partyId={partyId} />

      <div className="totals-bar">
        <div className="totals-cell">
          <span className="totals-label">Total Pieces</span>
          <span className="totals-value">{totalQty}</span>
        </div>
        <div className="totals-cell totals-grand">
          <span className="totals-label">Grand Total</span>
          <span className="totals-value">{formatINR(grandTotal)}</span>
        </div>
      </div>

      {missingRate.length > 0 && (
        <div className="warning-box">
          Rate not set for: {missingRate.map((r) => r.item.description || 'blank').join(', ')}.
          Please contact the owner to set rates before billing these items.
        </div>
      )}

      <section className="section">
        <h2 className="section-title">New Invoice</h2>
        {rows.length === 0 ? (
          <EmptyState message="No applicable items. Set them in the Owner section (Items & Rates)." />
        ) : (
          <div className="item-list">
            {rows.map((r) => {
              const q = qty[r.item.id!] || 0;
              const amount = r.rate != null ? q * r.rate : 0;
              return (
                <div className="item-row" key={r.item.id}>
                  <div className="item-info">
                    <div className="item-name">
                      {r.item.description || <em>(blank item)</em>}
                    </div>
                    <div className="item-rate">
                      {r.rate != null ? `Rate: ${formatINR(r.rate)}` : 'Rate not set'}
                    </div>
                  </div>
                  <div className="item-controls">
                    <Stepper value={q} onChange={(v) => setQ(r.item.id!, v)} />
                    <div className="item-amount">
                      {r.rate != null ? formatINR(amount) : '—'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="sticky-actions">
        <Button full large disabled={!canCreate} onClick={goConfirm}>
          Create Invoice
        </Button>
      </div>

      {party.type === 'resort' && (
        <section className="section monthly-promo">
          <div>
            <h2 className="section-title">Monthly resort bill</h2>
            <p className="muted">Collect daily quantities from confirmed invoices into the 1–31 bill sheet.</p>
          </div>
          <Link className="btn btn-secondary btn-full" to={`/party/${partyId}/monthly`}>Open Monthly Sheets →</Link>
        </section>
      )}

      <section className="section">
        <h2 className="section-title">{party.type === 'resort' ? 'Resort Invoice History' : 'Invoice History'}</h2>
        {!invoices || invoices.length === 0 ? (
          <EmptyState message="No invoices yet for this party." />
        ) : (
          <div className="card-list">
            {invoices.map((inv) => {
              const ist = formatIST(inv.invoiceTime);
              return (
                <Card key={inv.id} onClick={() => navigate(`/invoice/${inv.id}`)}>
                  <div className="card-row">
                    <span className="card-main">#{inv.invoiceNumber}</span>
                    <span className="card-sub">{ist.date}</span>
                  </div>
                  <div className="card-row">
                    <span className="card-sub">{inv.totalQuantity} pcs</span>
                    <span className="card-amount">{formatINR(inv.grandTotal)}</span>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
