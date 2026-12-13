import { Routes, Route, Navigate } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { OwnerProvider } from './context/OwnerContext';
import Home from './pages/Home';
import PartyDetail from './pages/PartyDetail';
import InvoiceConfirm from './pages/InvoiceConfirm';
import InvoiceView from './pages/InvoiceView';
import RequireOwner from './pages/owner/RequireOwner';
import OwnerHome from './pages/owner/OwnerHome';
import BusinessProfile from './pages/owner/BusinessProfile';
import PartyManagement from './pages/owner/PartyManagement';
import ItemManagement from './pages/owner/ItemManagement';
import RateManagement from './pages/owner/RateManagement';
import TemplateManagement from './pages/owner/TemplateManagement';
import DataManagement from './pages/owner/DataManagement';

export default function App() {
  return (
    <ToastProvider>
      <OwnerProvider>
        <div className="app-shell">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/party/:id" element={<PartyDetail />} />
            <Route path="/party/:id/confirm" element={<InvoiceConfirm />} />
            <Route path="/invoice/:id" element={<InvoiceView />} />

            <Route
              path="/owner"
              element={
                <RequireOwner>
                  <OwnerHome />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/business"
              element={
                <RequireOwner>
                  <BusinessProfile />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/parties"
              element={
                <RequireOwner>
                  <PartyManagement />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/items"
              element={
                <RequireOwner>
                  <ItemManagement />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/rates"
              element={
                <RequireOwner>
                  <RateManagement />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/template"
              element={
                <RequireOwner>
                  <TemplateManagement />
                </RequireOwner>
              }
            />
            <Route
              path="/owner/data"
              element={
                <RequireOwner>
                  <DataManagement />
                </RequireOwner>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </OwnerProvider>
    </ToastProvider>
  );
}
