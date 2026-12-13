import {
  createContext,
  useContext,
  useState,
  type ReactNode
} from 'react';
import { db } from '../db/database';
import { hashPin, isLegacyPinHash, verifyPin } from '../lib/security';

interface OwnerContextValue {
  unlocked: boolean;
  unlock: (pin: string) => Promise<boolean>;
  lock: () => void;
}

const OwnerContext = createContext<OwnerContextValue>({
  unlocked: false,
  unlock: async () => false,
  lock: () => {}
});

const SESSION_KEY = 'shree-owner-unlocked';

export function OwnerProvider({ children }: { children: ReactNode }) {
  const [unlocked, setUnlocked] = useState<boolean>(
    () => sessionStorage.getItem(SESSION_KEY) === '1'
  );

  const unlock = async (pin: string): Promise<boolean> => {
    const settings = await db.settings.get('settings');
    if (!settings) return false;
    const ok = await verifyPin(pin, settings.pinHash);
    if (ok) {
      // Upgrade existing fixed-salt hashes without forcing an owner reset.
      if (isLegacyPinHash(settings.pinHash)) {
        await db.settings.update('settings', { pinHash: await hashPin(pin), updatedAt: Date.now() });
      }
      sessionStorage.setItem(SESSION_KEY, '1');
      setUnlocked(true);
    }
    return ok;
  };

  const lock = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setUnlocked(false);
  };

  return (
    <OwnerContext.Provider value={{ unlocked, unlock, lock }}>
      {children}
    </OwnerContext.Provider>
  );
}

export function useOwner(): OwnerContextValue {
  return useContext(OwnerContext);
}
