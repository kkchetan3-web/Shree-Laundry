import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { LaundryItem } from '../../db/types';

export default function ItemManagement() {
  const toast = useToast();
  const items = useLiveQuery(() => db.items.orderBy('sequence').toArray(), []) ?? [];
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [active, setActive] = useState<Record<number, boolean>>({});

  // Initialise local state from DB once.
  if (items.length && Object.keys(active).length === 0) {
    const a: Record<number, boolean> = {};
    items.forEach((i) => (a[i.id!] = i.active));
    setActive(a);
  }

  const sorted = [...items].sort((a, b) => a.sequence - b.sequence);
  const descOf = (it: LaundryItem) =>
    edits[it.id!] !== undefined ? edits[it.id!] : it.description;

  const move = async (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= sorted.length) return;
    const a = sorted[index];
    const b = sorted[j];
    await db.items.update(a.id!, { sequence: b.sequence });
    await db.items.update(b.id!, { sequence: a.sequence });
  };

  const saveRow = async (it: LaundryItem) => {
    const d = (edits[it.id!] ?? it.description).trim();
    if (!d) {
      toast.show('Description cannot be empty. Enter a name or deactivate the row.', 'error');
      return;
    }
    await db.items.update(it.id!, { description: d, active: active[it.id!] });
    toast.show('Item saved.', 'success');
  };

  const toggleActive = async (it: LaundryItem) => {
    const nv = !active[it.id!];
    setActive((a) => ({ ...a, [it.id!]: nv }));
    await db.items.update(it.id!, { active: nv });
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Item Management</h1>
        <p className="muted">29 cash-memo rows · rows 24–29 are editable blanks</p>
      </div>

      <section className="section">
        <div className="item-admin-list">
          {sorted.map((it, idx) => {
            const isBlank = it.rowNumber >= 24;
            return (
              <div className="item-admin-row" key={it.id}>
                <div className="item-admin-row-num">{it.rowNumber}</div>
                <input
                  className="field-input"
                  value={descOf(it)}
                  placeholder={isBlank ? 'Add item name…' : ''}
                  onChange={(e) =>
                    setEdits((s) => ({ ...s, [it.id!]: e.target.value }))
                  }
                />
                <div className="item-admin-actions">
                  <button className="mini-btn" onClick={() => move(idx, -1)} aria-label="Move up">
                    ↑
                  </button>
                  <button className="mini-btn" onClick={() => move(idx, 1)} aria-label="Move down">
                    ↓
                  </button>
                  <button
                    className={`mini-btn ${active[it.id!] ? 'on' : 'off'}`}
                    onClick={() => toggleActive(it)}
                  >
                    {active[it.id!] ? 'On' : 'Off'}
                  </button>
                  <Button variant="secondary" onClick={() => saveRow(it)}>
                    Save
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
