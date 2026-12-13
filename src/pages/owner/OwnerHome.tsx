import { Link } from 'react-router-dom';
import { Card } from '../../components/ui';

const SECTIONS = [
  { to: '/owner/finance', label: 'Financial Dashboard', desc: 'Monthly billing, payments & outstanding balances' },
  { to: '/owner/payments', label: 'Payment Confirmation', desc: 'Checklist of received and pending invoices' },
  { to: '/owner/finance?view=calendar', label: 'Invoice & Cash Calendar', desc: 'Daily invoiced and received activity' },
  { to: '/owner/finance?view=calendar&calendar=payments', label: 'Payment Calendar', desc: 'Daily receipts by date received' },
  { to: '/owner/trash', label: 'Recycle Bin', desc: 'Restore or permanently remove deleted invoices' },
  { to: '/owner/business', label: 'Business Profile', desc: 'Name, proprietor, owner PIN' },
  { to: '/owner/parties', label: 'Resort & Client Management', desc: 'Add, edit, deactivate' },
  { to: '/owner/items', label: 'Item Management', desc: 'Separate resort linen and client apparel' },
  { to: '/owner/rates', label: 'Rate Management', desc: 'Set per-party rates' },
  { to: '/owner/template', label: 'Invoice Template', desc: 'Upload cash-memo image' },
  { to: '/owner/data', label: 'Data Management', desc: 'Backup & restore' }
];

export default function OwnerHome() {
  return (
    <div className="page">
      <div className="page-header">
        <Link to="/" className="back-link">
          ← Home
        </Link>
        <h1>Owner Section</h1>
        <p className="muted">Administration only</p>
      </div>

      <div className="owner-grid">
        {SECTIONS.map((s) => (
          <Link key={s.to} to={s.to} className="owner-tile">
            <div className="owner-tile-label">{s.label}</div>
            <div className="owner-tile-desc">{s.desc}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
