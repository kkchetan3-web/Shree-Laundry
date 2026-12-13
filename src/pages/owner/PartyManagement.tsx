import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button, Card, Modal } from '../../components/ui';
import PartyForm from '../../components/PartyForm';
import { useToast } from '../../context/ToastContext';
import type { Party, PartyType } from '../../db/types';

export default function PartyManagement() {
  const toast = useToast();
  const parties = useLiveQuery(() => db.parties.orderBy('name').toArray(), []) ?? [];
  const [addType, setAddType] = useState<PartyType | null>(null);
  const [edit, setEdit] = useState<Party | null>(null);

  const toggleStatus = async (p: Party) => {
    if (p.id == null) return;
    const next = p.status === 'active' ? 'inactive' : 'active';
    await db.parties.update(p.id, { status: next });
    toast.show(next === 'active' ? 'Reactivated.' : 'Deactivated.', 'info');
  };

  const resorts = parties.filter((p) => p.type === 'resort');
  const clients = parties.filter((p) => p.type === 'client');

  const renderList = (list: Party[], type: PartyType) => (
    <div className="card-list">
      {list.length === 0 && <p className="muted">None yet.</p>}
      {list.map((p) => (
        <Card key={p.id}>
          <div className="card-row">
            <span className="card-main">{p.name}</span>
            <span className={`badge ${p.status}`}>{p.status}</span>
          </div>
          <div className="card-actions">
            <Button variant="secondary" onClick={() => setEdit(p)}>
              Edit
            </Button>
            <Button variant="ghost" onClick={() => toggleStatus(p)}>
              {p.status === 'active' ? 'Deactivate' : 'Reactivate'}
            </Button>
          </div>
        </Card>
      ))}
      <Button variant="secondary" onClick={() => setAddType(type)}>
        + Add {type === 'resort' ? 'Resort' : 'Client'}
      </Button>
    </div>
  );

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Resort & Client Management</h1>
      </div>

      <section className="section">
        <h2 className="section-title">Resorts</h2>
        {renderList(resorts, 'resort')}
      </section>
      <section className="section">
        <h2 className="section-title">Clients</h2>
        {renderList(clients, 'client')}
      </section>

      {addType && (
        <Modal
          title={`Add ${addType === 'resort' ? 'Resort' : 'Client'}`}
          onClose={() => setAddType(null)}
        >
          <PartyForm
            type={addType}
            onSaved={() => setAddType(null)}
            onCancel={() => setAddType(null)}
          />
        </Modal>
      )}

      {edit && (
        <Modal title="Edit" onClose={() => setEdit(null)}>
          <PartyForm
            type={edit.type}
            initial={edit}
            onSaved={() => setEdit(null)}
            onCancel={() => setEdit(null)}
          />
        </Modal>
      )}
    </div>
  );
}
