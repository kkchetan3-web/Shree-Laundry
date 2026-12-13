import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { getBillingRows } from '../../lib/dbHelpers';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { parseRupees } from '../../lib/money';

export default function RateManagement() {
  const toast = useToast();
  const parties = useLiveQuery(
    () => db.parties.where('status').equals('active').toArray(),
    []
  ) ?? [];
  const [partyId, setPartyId] = useState<number | null>(null);
  const rows = useLiveQuery(() => (partyId ? getBillingRows(partyId) : []), [partyId]) ?? [];
  const [rates, setRates] = useState<Record<number, string>>({});

  if (rows.length && Object.keys(rates).length === 0) {
    const r: Record<number, string> = {};
    rows.forEach((row) => {
      r[row.item.id!] = row.rate != null ? (row.rate / 100).toString() : '';
    });
    setRates(r);
  }

  const save = async () => {
    if (partyId == null) return;
    for (const row of rows) {
      const raw = (rates[row.item.id!] ?? '').trim();
      if (raw !== '' && parseRupees(raw) < 0) {
        toast.show('Rates cannot be negative.', 'error');
        return;
      }
      const existing = await db.rates
        .where('[partyId+itemId]')
        .equals([partyId, row.item.id!])
        .first();
      if (raw === '') {
        if (existing) await db.rates.delete(existing.id!);
      } else {
        const paise = parseRupees(raw);
        if (existing) {
          await db.rates.update(existing.id!, {
            rate: paise,
            status: 'active',
            updatedAt: Date.now()
          });
        } else {
          await db.rates.add({
            partyId,
            itemId: row.item.id!,
            rate: paise,
            status: 'active',
            updatedAt: Date.now()
          });
        }
      }
    }
    toast.show('Rates saved.', 'success');
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Rate Management</h1>
        <p className="muted">Set different rates per resort/client</p>
      </div>

      <div className="field" style={{ margin: 16 }}>
        <span className="field-label">Select Resort / Client</span>
        <select
          className="field-input"
          value={partyId ?? ''}
          onChange={(e) => {
            setPartyId(e.target.value ? Number(e.target.value) : null);
            setRates({});
          }}
        >
          <option value="">— Choose —</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.type === 'resort' ? 'Resort' : 'Client'}: {p.name}
            </option>
          ))}
        </select>
      </div>

      {partyId != null && (
        <section className="section">
          <h2 className="section-title">Applicable Items & Rates (₹)</h2>
          <div className="rate-list">
            {rows.map((row) => (
              <div className="rate-row" key={row.item.id}>
                <span className="rate-name">{row.item.description || '(blank item)'}</span>
                <input
                  className="field-input rate-input"
                  type="number"
                  inputMode="decimal"
                  value={rates[row.item.id!] ?? ''}
                  placeholder="Rate"
                  onChange={(e) =>
                    setRates((s) => ({ ...s, [row.item.id!]: e.target.value }))
                  }
                />
                {rates[row.item.id!]?.trim() === '' && (
                  <span className="rate-warn">Not set</span>
                )}
              </div>
            ))}
          </div>
          <div style={{ padding: 16 }}>
            <Button full large onClick={save}>
              Save Rates
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
