import { type ReactNode } from 'react';
import { useOwner } from '../../context/OwnerContext';
import { Button, Field } from '../../components/ui';
import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';

// Gates the owner/administration section behind the owner PIN. Once unlocked
// during a session, the proprietor is not asked again for normal billing.
export default function RequireOwner({ children }: { children: ReactNode }) {
  const { unlocked, unlock, lock } = useOwner();
  const toast = useToast();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const settings = useLiveQuery(() => db.settings.get('settings'), []);

  if (unlocked) {
    return (
      <div>
        <button className="owner-lock" onClick={lock}>
          Lock Owner Section
        </button>
        {children}
      </div>
    );
  }

  const submit = async () => {
    setBusy(true);
    const ok = await unlock(pin);
    setBusy(false);
    if (!ok) {
      toast.show('Incorrect PIN. Please try again.', 'error');
      setPin('');
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1>Owner Section</h1>
      </div>
      <div className="owner-login">
        <p>Enter your owner PIN to continue.</p>
        <Field
          label="Owner PIN"
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="Enter PIN"
        />
        <Button full large disabled={busy || pin.length === 0} onClick={submit}>
          Unlock
        </Button>
        {settings?.defaultPinWarning && (
          <p className="hint">Initial PIN is 1234. Please change it in Business Profile.</p>
        )}
      </div>
    </div>
  );
}
