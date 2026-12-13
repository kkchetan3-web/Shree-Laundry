import { lazy, Suspense, type ReactNode } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { OwnerProvider } from './context/OwnerContext';
import { Spinner } from './components/ui';
import AndroidBackHandler from './components/AndroidBackHandler';
import Home from './pages/Home';

// Keep the initial billing/home experience small. PDF rendering and owner-only
// management screens are loaded only when those routes open.
const PartyDetail = lazy(() => import('./pages/PartyDetail'));
const InvoiceConfirm = lazy(() => import('./pages/InvoiceConfirm'));
const InvoiceView = lazy(() => import('./pages/InvoiceView'));
const MonthlyBilling = lazy(() => import('./pages/MonthlyBilling'));
const RequireOwner = lazy(() => import('./pages/owner/RequireOwner'));
const OwnerHome = lazy(() => import('./pages/owner/OwnerHome'));
const BusinessProfile = lazy(() => import('./pages/owner/BusinessProfile'));
const PartyManagement = lazy(() => import('./pages/owner/PartyManagement'));
const ItemManagement = lazy(() => import('./pages/owner/ItemManagement'));
const RateManagement = lazy(() => import('./pages/owner/RateManagement'));
const TemplateManagement = lazy(() => import('./pages/owner/TemplateManagement'));
const DataManagement = lazy(() => import('./pages/owner/DataManagement'));
const FinanceDashboard = lazy(() => import('./pages/owner/FinanceDashboard'));
const PaymentConfirmation = lazy(() => import('./pages/owner/PaymentConfirmation'));
const RecycleBin = lazy(() => import('./pages/owner/RecycleBin'));

function OwnerRoute({ children }: { children: ReactNode }) {
  return <RequireOwner>{children}</RequireOwner>;
}

export default function App() {
  return (
    <ToastProvider>
      <OwnerProvider>
        <div className="app-shell">
          <AndroidBackHandler />
          <Suspense fallback={<Spinner label="Loading…" />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/party/:id" element={<PartyDetail />} />
              <Route path="/party/:id/confirm" element={<InvoiceConfirm />} />
              <Route path="/invoice/:id" element={<InvoiceView />} />
              <Route path="/party/:id/monthly" element={<MonthlyBilling />} />

              <Route path="/owner" element={<OwnerRoute><OwnerHome /></OwnerRoute>} />
              <Route path="/owner/business" element={<OwnerRoute><BusinessProfile /></OwnerRoute>} />
              <Route path="/owner/parties" element={<OwnerRoute><PartyManagement /></OwnerRoute>} />
              <Route path="/owner/items" element={<OwnerRoute><ItemManagement /></OwnerRoute>} />
              <Route path="/owner/rates" element={<OwnerRoute><RateManagement /></OwnerRoute>} />
              <Route path="/owner/template" element={<OwnerRoute><TemplateManagement /></OwnerRoute>} />
              <Route path="/owner/data" element={<OwnerRoute><DataManagement /></OwnerRoute>} />
              <Route path="/owner/finance" element={<OwnerRoute><FinanceDashboard /></OwnerRoute>} />
              <Route path="/owner/payments" element={<OwnerRoute><PaymentConfirmation /></OwnerRoute>} />
              <Route path="/owner/trash" element={<OwnerRoute><RecycleBin /></OwnerRoute>} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </div>
      </OwnerProvider>
    </ToastProvider>
  );
}
