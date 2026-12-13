import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { db } from '../db/database';
import { getNativeBackTarget } from '../lib/nativeBack';

export default function AndroidBackHandler() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = useRef({ navigate, pathname });
  current.current = { navigate, pathname };

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;

    let disposed = false;
    let listener: PluginListenerHandle | undefined;

    const register = async () => {
      const handle = await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
        const { navigate: go, pathname: currentPath } = current.current;

        // Keep the app in the background at its home screen instead of
        // unexpectedly terminating it on the first hardware Back press.
        if (currentPath === '/') {
          void CapacitorApp.minimizeApp().catch(() => {});
          return;
        }

        if (canGoBack) {
          go(-1);
          return;
        }

        const invoiceMatch = currentPath.match(/^\/invoice\/(\d+)\/?$/);
        if (invoiceMatch) {
          void db.invoices
            .get(Number(invoiceMatch[1]))
            .then((invoice) => go(invoice ? `/party/${invoice.partyId}` : '/', { replace: true }))
            .catch(() => go('/', { replace: true }));
          return;
        }

        go(getNativeBackTarget(currentPath) ?? '/', { replace: true });
      });

      if (disposed) void handle.remove();
      else listener = handle;
    };

    void register().catch(() => {});
    return () => {
      disposed = true;
      void listener?.remove();
    };
  }, []);

  return null;
}
