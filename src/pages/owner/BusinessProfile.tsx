import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button, Field } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { hashPin, verifyPin } from '../../lib/security';

export default function BusinessProfile() {
  const toast = useToast();
  const business = useLiveQuery(() => db.business.get('business'), []);
  const settings = useLiveQuery(() => db.settings.get('settings'), []);

  const [name, setName] = useState('');
  const [proprietor, setProprietor] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');

  // PIN change
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');

  // Sync local state once data loads
  if (business && name === '' && proprietor === '') {
    setName(business.name);
    setProprietor(business.proprietor);
    setAddress(business.address ?? '');
    setPhone(business.phone ?? '');
  }

  const saveBusiness = async () => {
    if (!business) return;
    if (!name.trim()) {
      toast.show('Business name cannot be empty.', 'error');
      return;
    }
    await db.business.update('business', {
      name: name.trim(),
      proprietor: proprietor.trim() || business.proprietor,
      address: address.trim() || undefined,
      phone: phone.trim() || undefined,
      updatedAt: Date.now()
    });
    toast.show('Business profile saved.', 'success');
  };

  const changePin = async () => {
    if (!settings) return;
    if (!(await verifyPin(cur, settings.pinHash))) {
      toast.show('Current PIN is incorrect.', 'error');
      return;
    }
    if (!/^\d{4,12}$/.test(next)) {
      toast.show('New PIN must contain 4 to 12 digits.', 'error');
      return;
    }
    if (next !== next2) {
      toast.show('New PIN entries do not match.', 'error');
      return;
    }
    const newHash = await hashPin(next);
    await db.settings.update('settings', { pinHash: newHash, defaultPinWarning: false, updatedAt: Date.now() });
    setCur('');
    setNext('');
    setNext2('');
    toast.show('PIN changed successfully.', 'success');
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Business Profile</h1>
      </div>

      <section className="section">
        <h2 className="section-title">Details</h2>
        <div className="form-stack">
          <Field label="Business Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Field
            label="Proprietor"
            value={proprietor}
            onChange={(e) => setProprietor(e.target.value)}
          />
          <Field label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
          <Field
            label="Phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
          />
          <Button onClick={saveBusiness}>Save Profile</Button>
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">Change Owner PIN</h2>
        {settings?.defaultPinWarning && (
          <div className="info-box">
            You are using the default PIN (1234). Please change it for security.
          </div>
        )}
        <div className="form-stack">
          <Field
            label="Current PIN"
            type="password"
            inputMode="numeric"
            value={cur}
            onChange={(e) => setCur(e.target.value)}
          />
          <Field
            label="New PIN (4–12 digits)"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={12}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <Field
            label="Confirm New PIN"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={12}
            value={next2}
            onChange={(e) => setNext2(e.target.value)}
          />
          <Button onClick={changePin}>Change PIN</Button>
        </div>
      </section>
    </div>
  );
}
