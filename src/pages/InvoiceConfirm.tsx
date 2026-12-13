import { useRef, useState } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  createInvoice,
  DuplicateInvoiceError,
  type DraftLine
} from '../lib/dbHelpers';
import { Button, EmptyState } from '../components/ui';
import { formatINR } from '../lib/money';
import { formatIST } from '../lib/time';
import { useToast } from '../context/ToastContext';

interface ConfirmState {
  partyId: number;
  lines: DraftLine[];
  invoiceTime: number;
  totalQty: number;
  grandTotal: number;
}

export default function InvoiceConfirm() {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const state = location.state as ConfirmState | null;

  const party = useLiveQuery(
    () => (state ? db.parties.get(state.partyId) : undefined),
    [state]
  );

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [dup, setDup] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmedRef = useRef(false);

  const onNumberChange = async (v: string) => {
    setInvoiceNumber(v);
    if (!v.trim()) {
      setDup(false);
      return;
    }
    const ex = await db.invoices.where('invoiceNumber').equals(v.trim()).first();
    setDup(!!ex);
  };

  const confirm = async () => {
    if (!state) return;
    if (!invoiceNumber.trim()) {
      toast.show('Please enter the invoice number.', 'error');
      return;
    }
    if (dup) {
      toast.show('This invoice number already exists. Use a different number.', 'error');
      return;
    }
    if (confirmedRef.current) return; // guard against double-tap
    confirmedRef.current = true;
    setBusy(true);
    try {
      const invId = await createInvoice({
        partyId: state.partyId,
        invoiceNumber,
        invoiceTime: state.invoiceTime,
        lines: state.lines
      });
      toast.show('Invoice saved successfully.', 'success');
      navigate(`/invoice/${invId}`, { replace: true });
    } catch (e) {
      confirmedRef.current = false;
      setBusy(false);
      if (e instanceof DuplicateInvoiceError) {
        setDup(true);
        toast.show('This invoice number already exists.', 'error');
      } else {
        toast.show('Unable to save invoice. Please try again.', 'error');
      }
    }
  };

  if (!state) {
    return (
      <div className="page">
        <EmptyState message="No invoice data. Please start from a party." />
        <Link to="/" className="back-link">
          ← Back to Home
        </Link>
      </div>
    );
  }

  const ist = formatIST(state.invoiceTime);

  return (
    <div className="page">
      <div className="page-header">
        <Link to={`/party/${state.partyId}`} className="back-link">
          ← Go Back and Edit
        </Link>
        <h1>Confirm Invoice</h1>
      </div>

      <div className="summary-box">
        <div className="summary-row">
          <span>Party</span>
          <strong>{party?.name ?? '—'}</strong>
        </div>
        <div className="summary-row">
          <span>Date</span>
          <strong>{ist.date}</strong>
        </div>
        <div className="summary-row">
          <span>Time</span>
          <strong>{ist.time}</strong>
        </div>
      </div>

      <div className="field" style={{ marginTop: 16 }}>
        <span className="field-label">Invoice Number</span>
        <input
          className="field-input"
          value={invoiceNumber}
          onChange={(e) => onNumberChange(e.target.value)}
          placeholder="Enter invoice number as on cash memo"
          inputMode="text"
        />
      </div>
      {dup && (
        <div className="warning-box">
          This invoice number already exists. Please use a different number — the
          existing invoice will not be overwritten.
        </div>
      )}

      <section className="section">
        <h2 className="section-title">Items</h2>
        <div className="confirm-table">
          <div className="confirm-head">
            <span>Item</span>
            <span>Qty</span>
            <span>Rate</span>
            <span>Amount</span>
          </div>
          {state.lines.map((l, i) => (
            <div className="confirm-line" key={i}>
              <span className="confirm-item">{l.description}</span>
              <span>{l.quantity}</span>
              <span>{formatINR(l.rate)}</span>
              <span>{formatINR(l.quantity * l.rate)}</span>
            </div>
          ))}
          <div className="confirm-total">
            <span>Total Pieces: {state.totalQty}</span>
            <span>Grand Total: {formatINR(state.grandTotal)}</span>
          </div>
        </div>
      </section>

      <div className="sticky-actions">
        <Button variant="secondary" onClick={() => navigate(`/party/${state.partyId}`)}>
          Go Back and Edit
        </Button>
        <Button full large disabled={busy || dup || !invoiceNumber.trim()} onClick={confirm}>
          Confirm Invoice
        </Button>
      </div>
    </div>
  );
}
