import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { getPartyRateRows } from '../../lib/dbHelpers';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { parseRupeesStrict } from '../../lib/money';

export default function RateManagement() {
  const toast = useToast();
  const parties = useLiveQuery(
    () => db.parties.where('status').equals('active').toArray(),
    []
  ) ?? [];
  const [partyId, setPartyId] = useState<number | null>(null);
  const rows = useLiveQuery(
    () => (partyId ? getPartyRateRows(partyId) : []),
    [partyId]
  ) ?? [];
  const [rates, setRates] = useState<Record<number, string>>({});
  const [applicability, setApplicability] = useState<Record<number, boolean>>({});

  if (rows.length && Object.keys(rates).length === 0) {
    const rateValues: Record<number, string> = {};
    const applicableValues: Record<number, boolean> = {};
    rows.forEach((row) => {
      rateValues[row.item.id!] = row.rate != null ? (row.rate / 100).toString() : '';
      applicableValues[row.item.id!] = row.applicable;
    });
    setRates(rateValues);
    setApplicability(applicableValues);
  }

  const save = async () => {
    if (partyId == null) return;
    for (const row of rows) {
      const raw = (rates[row.item.id!] ?? '').trim();
      if ((applicability[row.item.id!] ?? row.applicable) && raw !== '' && parseRupeesStrict(raw) == null) {
        toast.show('Enter a valid non-negative rate with up to 2 decimal places.', 'error');
        return;
      }
    }

    await db.transaction('rw', db.partyItems, db.rates, async () => {
      for (const row of rows) {
        const itemId = row.item.id!;
        const applicable = applicability[itemId] ?? row.applicable;
        const partyItem = await db.partyItems.where('[partyId+itemId]').equals([partyId, itemId]).first();
        if (partyItem) {
          await db.partyItems.update(partyItem.id!, { applicable });
        } else {
          await db.partyItems.add({ partyId, itemId, applicable });
        }

        // Retain configured rates while an item is temporarily not applicable.
        if (!applicable) continue;
        const raw = (rates[itemId] ?? '').trim();
        const existing = await db.rates.where('[partyId+itemId]').equals([partyId, itemId]).first();
        if (raw === '') {
          if (existing) await db.rates.delete(existing.id!);
        } else {
          const paise = parseRupeesStrict(raw)!;
          if (existing) {
            await db.rates.update(existing.id!, { rate: paise, status: 'active', updatedAt: Date.now() });
          } else {
            await db.rates.add({ partyId, itemId, rate: paise, status: 'active', updatedAt: Date.now() });
          }
        }
      }
    });
    toast.show('Applicability and rates saved.', 'success');
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Rate Management</h1>
        <p className="muted">Set item applicability and different rates per resort/client</p>
      </div>

      <div className="field" style={{ margin: 16 }}>
        <span className="field-label">Select Resort / Client</span>
        <select
          className="field-input"
          value={partyId ?? ''}
          onChange={(e) => {
            setPartyId(e.target.value ? Number(e.target.value) : null);
            setRates({});
            setApplicability({});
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
            {rows.map((row) => {
              const isApplicable = applicability[row.item.id!] ?? row.applicable;
              return (
                <div className="rate-row" key={row.item.id}>
                  <span className="rate-name">{row.item.description || '(blank item)'}</span>
                  <label className="rate-applicable">
                    <input
                      type="checkbox"
                      checked={isApplicable}
                      onChange={(e) => setApplicability((s) => ({ ...s, [row.item.id!]: e.target.checked }))}
                    />
                    Bill
                  </label>
                  <input
                    className="field-input rate-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    disabled={!isApplicable}
                    value={rates[row.item.id!] ?? ''}
                    placeholder="Rate"
                    onChange={(e) => setRates((s) => ({ ...s, [row.item.id!]: e.target.value }))}
                  />
                  {isApplicable && (rates[row.item.id!] ?? '').trim() === '' && (
                    <span className="rate-warn">Not set</span>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ padding: 16 }}>
            <Button full large onClick={save}>
              Save Rates & Applicability
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
