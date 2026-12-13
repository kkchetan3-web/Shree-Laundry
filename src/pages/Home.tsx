import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { Button, Card, Modal, EmptyState } from '../components/ui';
import PartyForm from '../components/PartyForm';
import type { PartyType } from '../db/types';

export default function Home() {
  const navigate = useNavigate();
  const business = useLiveQuery(() => db.business.get('business'), []);
  const parties = useLiveQuery(() => db.parties.orderBy('name').toArray(), []) ?? [];

  const [query, setQuery] = useState('');
  const [modalType, setModalType] = useState<PartyType | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const q = query.trim().toLowerCase();
  const filtered = parties.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      (p.contactPerson ?? '').toLowerCase().includes(q) ||
      (p.mobile ?? '').includes(q)
  );
  const resorts = filtered.filter((p) => p.type === 'resort' && p.status === 'active');
  const clients = filtered.filter((p) => p.type === 'client' && p.status === 'active');

  return (
    <div className="page">
      <header className="home-header">
        <div className="brand">
          <div className="brand-logo">SL</div>
          <div>
            <h1 className="brand-name">{business?.name ?? 'Shree Laundry'}</h1>
            <p className="brand-sub">Proprietor: {business?.proprietor ?? 'S. M. Dhargalkar'}</p>
          </div>
        </div>
        <div className="home-menu-wrap">
          <button
            type="button"
            className="home-menu-toggle"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span aria-hidden="true">☰</span>
            <span className="home-menu-toggle-label">Menu</span>
          </button>
          {menuOpen && <nav className="home-menu-panel" aria-label="App features">
            <Link to="/owner/finance" onClick={() => setMenuOpen(false)}>Financial dashboard</Link>
            <Link to="/owner/payments" onClick={() => setMenuOpen(false)}>Payment confirmation</Link>
            <Link to="/owner/finance?view=calendar" onClick={() => setMenuOpen(false)}>Invoice calendar</Link>
            <Link to={{ pathname: '/owner/finance', search: '?view=calendar&calendar=payments' }} onClick={() => setMenuOpen(false)}>Payment calendar</Link>
            <Link to="/owner/trash" onClick={() => setMenuOpen(false)}>Recycle bin</Link>
            <Link className="home-menu-admin" to="/owner" onClick={() => setMenuOpen(false)}>Owner section</Link>
          </nav>}
        </div>
      </header>

      <div className="search-wrap">
        <input
          className="search-input"
          placeholder="Search resort, client or contact…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          inputMode="search"
        />
      </div>

      <section className="section">
        <div className="section-title-row">
          <h2 className="section-title">Resorts</h2>
          <Button variant="secondary" onClick={() => setModalType('resort')}>
            + Add Resort
          </Button>
        </div>
        {resorts.length === 0 ? (
          <EmptyState message={q ? 'No resorts match your search.' : 'No resorts added yet.'} />
        ) : (
          <div className="card-list">
            {resorts.map((r) => (
              <Card key={r.id} className="party-card resort-card" onClick={() => navigate(`/party/${r.id}`)}>
                <span className="party-badge resort-badge" aria-hidden="true">R</span>
                <div className="party-card-copy">
                  <div className="card-row"><span className="card-main">{r.name}</span><span className="party-open">Open →</span></div>
                  <div className="card-sub">{r.contactPerson || r.mobile || 'Resort billing & monthly sheets'}</div>
                  {r.contactPerson && r.mobile && <div className="card-sub">{r.mobile}</div>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-title-row">
          <h2 className="section-title">Clients</h2>
          <Button variant="secondary" onClick={() => setModalType('client')}>
            + Add Client
          </Button>
        </div>
        {clients.length === 0 ? (
          <EmptyState message={q ? 'No clients match your search.' : 'No clients added yet.'} />
        ) : (
          <div className="card-list">
            {clients.map((c) => (
              <Card key={c.id} className="party-card client-card" onClick={() => navigate(`/party/${c.id}`)}>
                <span className="party-badge client-badge" aria-hidden="true">C</span>
                <div className="party-card-copy">
                  <div className="card-row"><span className="card-main">{c.name}</span><span className="party-open">Open →</span></div>
                  <div className="card-sub">{c.contactPerson || c.mobile || 'Apparel billing'}</div>
                  {c.contactPerson && c.mobile && <div className="card-sub">{c.mobile}</div>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {modalType && (
        <Modal
          title={`Add ${modalType === 'resort' ? 'Resort' : 'Client'}`}
          onClose={() => setModalType(null)}
        >
          <PartyForm
            type={modalType}
            onSaved={() => setModalType(null)}
            onCancel={() => setModalType(null)}
          />
        </Modal>
      )}
    </div>
  );
}
