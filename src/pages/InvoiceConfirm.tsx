import { useEffect, useRef, useState } from 'react';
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
import { suggestNextInvoiceNumber } from '../lib/invoiceNumbers';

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

  const partyInvoices = useLiveQuery(
    () => (state ? db.invoices.where('partyId').equals(state.partyId).toArray() : []),
    [state?.partyId]
  );
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [numberTouched, setNumberTouched] = useState(false);
  const suggestedNumber = partyInvoices ? suggestNextInvoiceNumber(partyInvoices.map((invoice) => invoice.invoiceNumber)) : '';
  const duplicate = Boolean(invoiceNumber.trim() && partyInvoices?.some(
    (invoice) => invoice.invoiceNumber === invoiceNumber.trim()
  ));
  const [busy, setBusy] = useState(false);
  const confirmedRef = useRef(false);

  useEffect(() => {
    if (!numberTouched && suggestedNumber) setInvoiceNumber(suggestedNumber);
  }, [numberTouched, suggestedNumber]);

  const confirm = async () => {
    if (!state) return;
    if (!invoiceNumber.trim()) {
      toast.show('Please enter the invoice number.', 'error');
      return;
    }
    if (duplicate) {
      toast.show('This invoice number already exists for this resort/client. Use a different number.', 'error');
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
        toast.show('This invoice number already exists for this resort/client. Use a different number.', 'error');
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
          onChange={(e) => { setNumberTouched(true); setInvoiceNumber(e.target.value); }}
          placeholder="Invoice number"
          inputMode="text"
        />
      </div>
      {partyInvoices && <p className="hint">Suggested next number for {party?.name ?? 'this party'}: {suggestedNumber}. You can change it; numbering is separate for each resort/client.</p>}
      {duplicate && (
        <div className="warning-box">
          This invoice number already exists for this resort/client. Use a different number —
          the existing invoice will not be overwritten.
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
        <Button full large disabled={busy || duplicate || !invoiceNumber.trim() || !partyInvoices} onClick={confirm}>
          Confirm Invoice
        </Button>
      </div>
    </div>
  );
}
