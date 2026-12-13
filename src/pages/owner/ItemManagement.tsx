import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { addCatalogItem } from '../../lib/dbHelpers';
import type { LaundryItem } from '../../db/types';

export default function ItemManagement() {
  const toast = useToast();
  const [catalog, setCatalog] = useState<'resort' | 'client'>('resort');
  const allItems = useLiveQuery(() => db.items.orderBy('sequence').toArray(), []) ?? [];
  const items = allItems.filter((item) => (item.catalog ?? 'resort') === catalog);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [active, setActive] = useState<Record<number, boolean>>({});
  const [newDescription, setNewDescription] = useState('');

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
    await db.items.update(it.id!, { description: d, active: active[it.id!] ?? it.active });
    toast.show('Item saved.', 'success');
  };

  const toggleActive = async (it: LaundryItem) => {
    const nv = !(active[it.id!] ?? it.active);
    setActive((a) => ({ ...a, [it.id!]: nv }));
    await db.items.update(it.id!, { active: nv });
  };

  const addItem = async () => {
    try {
      await addCatalogItem(catalog, newDescription);
      setNewDescription('');
      toast.show(`Added item to ${catalog === 'resort' ? 'resort' : 'client'} inventory. Set its party rates in Rate Management.`, 'success');
    } catch (error) {
      const message = error instanceof Error && error.message === 'ITEM_CATALOG_FULL'
        ? 'All 29 item rows are in use. Deactivate or rename an existing item first.'
        : error instanceof Error && error.message === 'DUPLICATE_ITEM_DESCRIPTION'
          ? 'An item with that name already exists in this catalog.'
          : 'Enter an item name up to 80 characters.';
      toast.show(message, 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Item Management</h1>
        <p className="muted">Owner PIN protected · rename items with Save. New invoices and regenerated monthly sheets use the updated names.</p>
      </div>

      <div className="catalog-tabs" role="tablist" aria-label="Item catalog">
        <button className={catalog === 'resort' ? 'catalog-tab selected' : 'catalog-tab'} onClick={() => setCatalog('resort')}>Resort linen</button>
        <button className={catalog === 'client' ? 'catalog-tab selected' : 'catalog-tab'} onClick={() => setCatalog('client')}>Client apparel</button>
      </div>

      <p className="hint">{catalog === 'resort' ? '29 cash-memo rows · rows 24–29 are editable blanks.' : 'Client items and rates are independent from resort linen.'}</p>
      <div className="catalog-add-row">
        <input className="field-input" value={newDescription} maxLength={80} placeholder={catalog === 'resort' ? 'Add a resort linen item…' : 'Add a client apparel item…'} onChange={(event) => setNewDescription(event.target.value)} />
        <Button disabled={!newDescription.trim()} onClick={addItem}>Add Item</Button>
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
                    className={`mini-btn ${(active[it.id!] ?? it.active) ? 'on' : 'off'}`}
                    onClick={() => toggleActive(it)}
                  >
                    {(active[it.id!] ?? it.active) ? 'On' : 'Off'}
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
