import { useState } from 'react';
import { db } from '../db/database';
import { addParty, updateParty } from '../lib/dbHelpers';
import { Button, Field, TextArea } from './ui';
import { useToast } from '../context/ToastContext';
import type { Party, PartyType } from '../db/types';

export default function PartyForm({
  type,
  initial,
  onSaved,
  onCancel
}: {
  type: PartyType;
  initial?: Party;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? '');
  const [contact, setContact] = useState(initial?.contactPerson ?? '');
  const [mobile, setMobile] = useState(initial?.mobile ?? '');
  const [address, setAddress] = useState(initial?.address ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');

  const label = type === 'resort' ? 'Resort' : 'Client';

  const save = async () => {
    const n = name.trim();
    if (!n) {
      toast.show(`Please enter the ${label.toLowerCase()} name.`, 'error');
      return;
    }
    const dup = await db.parties
      .filter(
        (p) =>
          p.type === type &&
          p.name.toLowerCase() === n.toLowerCase() &&
          p.id !== initial?.id
      )
      .first();
    if (dup) {
      toast.show(`A ${label.toLowerCase()} with this name already exists.`, 'error');
      return;
    }

    const party: Party = {
      type,
      name: n,
      contactPerson: contact || undefined,
      mobile: mobile || undefined,
      address: address || undefined,
      notes: notes || undefined,
      status: initial?.status ?? 'active',
      createdAt: initial?.createdAt ?? Date.now()
    };

    try {
      if (initial?.id != null) {
        await updateParty({ ...party, id: initial.id });
      } else {
        await addParty(party);
      }
      toast.show('Saved successfully.', 'success');
      onSaved();
    } catch {
      toast.show('Unable to save. Please try again.', 'error');
    }
  };

  return (
    <div className="form-stack">
      <Field
        label={`${label} Name *`}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={`Enter ${label.toLowerCase()} name`}
      />
      <Field
        label="Contact Person (optional)"
        value={contact}
        onChange={(e) => setContact(e.target.value)}
        placeholder="e.g. Manager"
      />
      <Field
        label="Mobile Number (optional)"
        type="tel"
        inputMode="numeric"
        value={mobile}
        onChange={(e) => setMobile(e.target.value)}
        placeholder="e.g. 9999999999"
      />
      <Field
        label="Address (optional)"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder="Enter address"
      />
      <TextArea
        label="Notes (optional)"
        value={notes}
        onChange={setNotes}
        placeholder="Any extra notes"
      />
      <div className="form-actions">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={save}>Save {label}</Button>
      </div>
    </div>
  );
}
