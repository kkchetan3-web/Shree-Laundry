import type { Invoice, InvoicePayment, Party } from '../db/types';
import { currentISTMonthKey, daysInMonth, isValidDateKey, isValidMonthKey, istDateKey, monthDayKey } from './financeDates';

export type PaymentState = 'unpaid' | 'partial' | 'paid';
export interface FinanceInvoice extends Invoice {
  partyName: string;
  partyType: Party['type'];
  paid: number;
  balance: number;
  paymentState: PaymentState;
  invoiceDate: string;
  checklistPaid: boolean;
  hasLegacyPayments: boolean;
}
export interface FinanceDay {
  date: string;
  billed: number;
  received: number;
  invoices: FinanceInvoice[];
}
export interface PartyFinance {
  partyId: number;
  partyName: string;
  partyType: Party['type'];
  billed: number;
  received: number;
  outstandingIssued: number;
}
export interface MonthlyFinance {
  month: string;
  days: FinanceDay[];
  billed: number;
  received: number;
  outstandingIssued: number;
  outstandingAll: number;
  parties: PartyFinance[];
  invoices: FinanceInvoice[];
  payments: InvoicePayment[];
  reversedPayments: InvoicePayment[];
}
export interface FinancialTotals {
  month: string;
  totalReceived: number;
  totalOutstanding: number;
  monthReceived: number;
  monthOutstanding: number;
}

interface FinancialSnapshot {
  financeInvoices: FinanceInvoice[];
  validPayments: InvoicePayment[];
  invoiceById: Map<number, FinanceInvoice>;
}

/**
 * Shared source of truth for all financial screens. Payments are counted once
 * per unique requestId, only when attached to a confirmed invoice and dated no
 * later than today in IST. Invoice balances are computed from those receipts.
 */
function createFinancialSnapshot(input: {
  invoices: Invoice[];
  payments: InvoicePayment[];
  parties: Party[];
  now: number;
}): FinancialSnapshot {
  const today = istDateKey(input.now);
  const partyMap = new Map(input.parties.filter((party) => party.id != null).map((party) => [party.id!, party]));
  const confirmedInvoices = input.invoices.filter((invoice) => invoice.status === 'confirmed' && invoice.deletedAt == null && invoice.id != null);
  const invoiceIds = new Set(confirmedInvoices.map((invoice) => invoice.id!));
  const seenRequestIds = new Set<string>();
  const validPayments: InvoicePayment[] = [];
  for (const payment of input.payments) {
    if (!invoiceIds.has(payment.invoiceId) || typeof payment.requestId !== 'string' || !payment.requestId || seenRequestIds.has(payment.requestId)) continue;
    seenRequestIds.add(payment.requestId);
    if (
      payment.reversedAt != null ||
      !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
      !isValidDateKey(payment.receivedDate) || payment.receivedDate > today
    ) continue;
    validPayments.push(payment);
  }

  const paymentsByInvoice = new Map<number, InvoicePayment[]>();
  for (const payment of validPayments) {
    const bucket = paymentsByInvoice.get(payment.invoiceId) ?? [];
    bucket.push(payment);
    paymentsByInvoice.set(payment.invoiceId, bucket);
  }
  const financeInvoices: FinanceInvoice[] = confirmedInvoices.map((invoice) => {
    const party = partyMap.get(invoice.partyId);
    const invoicePayments = paymentsByInvoice.get(invoice.id!) ?? [];
    const paid = invoicePayments.reduce((sum, payment) => sum + payment.amount, 0);
    return {
      ...invoice,
      partyName: party?.name ?? 'Unknown party',
      partyType: party?.type ?? 'client',
      paid,
      balance: Math.max(0, invoice.grandTotal - paid),
      paymentState: paid >= invoice.grandTotal ? 'paid' : paid === 0 ? 'unpaid' : 'partial',
      invoiceDate: istDateKey(invoice.invoiceTime),
      checklistPaid: invoicePayments.some((payment) => payment.checklistEntry === true),
      hasLegacyPayments: invoicePayments.some((payment) => payment.checklistEntry !== true)
    };
  });
  return {
    financeInvoices,
    validPayments,
    invoiceById: new Map(financeInvoices.map((invoice) => [invoice.id!, invoice]))
  };
}

/** Full active invoice list for the payment confirmation checklist. */
export function calculateAllInvoiceFinances(input: {
  invoices: Invoice[];
  payments: InvoicePayment[];
  parties: Party[];
  now?: number;
}): FinanceInvoice[] {
  return createFinancialSnapshot({ ...input, now: input.now ?? Date.now() }).financeInvoices;
}

/** Totals used by the directory, party screens, and the monthly dashboard. */
export function calculateFinancialTotals(input: {
  invoices: Invoice[];
  payments: InvoicePayment[];
  parties: Party[];
  partyId?: number;
  month?: string;
  now?: number;
}): FinancialTotals {
  const now = input.now ?? Date.now();
  const month = input.month ?? currentISTMonthKey(now);
  if (!isValidMonthKey(month)) throw new Error('INVALID_MONTH');
  const snapshot = createFinancialSnapshot({ ...input, now });
  const invoices = snapshot.financeInvoices.filter((invoice) => input.partyId == null || invoice.partyId === input.partyId);
  const invoiceIds = new Set(invoices.map((invoice) => invoice.id!));
  const payments = snapshot.validPayments.filter((payment) => invoiceIds.has(payment.invoiceId));
  const monthInvoices = invoices.filter((invoice) => invoice.invoiceDate.startsWith(month));
  const monthPayments = payments.filter((payment) => payment.receivedDate.startsWith(month));
  return {
    month,
    totalReceived: payments.reduce((sum, payment) => sum + payment.amount, 0),
    totalOutstanding: invoices.reduce((sum, invoice) => sum + invoice.balance, 0),
    monthReceived: monthPayments.reduce((sum, payment) => sum + payment.amount, 0),
    monthOutstanding: monthInvoices.reduce((sum, invoice) => sum + invoice.balance, 0)
  };
}

/** Pure, integer-paise monthly aggregation; billing follows invoice date, cash follows receipt date. */
export function calculateMonthlyFinance(input: {
  month: string;
  invoices: Invoice[];
  payments: InvoicePayment[];
  parties: Party[];
  now?: number;
}): MonthlyFinance {
  if (!isValidMonthKey(input.month)) throw new Error('INVALID_MONTH');
  const now = input.now ?? Date.now();
  const snapshot = createFinancialSnapshot({ ...input, now });
  const length = daysInMonth(input.month);
  const dayBuckets = new Map<string, FinanceDay>();
  for (let day = 1; day <= length; day++) {
    const date = monthDayKey(input.month, day);
    dayBuckets.set(date, { date, billed: 0, received: 0, invoices: [] });
  }

  const monthInvoices = snapshot.financeInvoices.filter((invoice) => invoice.invoiceDate.startsWith(input.month));
  const monthPayments = snapshot.validPayments.filter((payment) => payment.receivedDate.startsWith(input.month));
  for (const invoice of monthInvoices) {
    const bucket = dayBuckets.get(invoice.invoiceDate);
    if (!bucket) continue;
    bucket.billed += invoice.grandTotal;
    bucket.invoices.push(invoice);
  }
  for (const payment of monthPayments) {
    const bucket = dayBuckets.get(payment.receivedDate);
    if (bucket) bucket.received += payment.amount;
  }

  const partyBuckets = new Map<number, PartyFinance>();
  const getPartyBucket = (invoice: FinanceInvoice) => {
    let bucket = partyBuckets.get(invoice.partyId);
    if (!bucket) {
      bucket = { partyId: invoice.partyId, partyName: invoice.partyName, partyType: invoice.partyType, billed: 0, received: 0, outstandingIssued: 0 };
      partyBuckets.set(invoice.partyId, bucket);
    }
    return bucket;
  };
  for (const invoice of monthInvoices) {
    const bucket = getPartyBucket(invoice);
    bucket.billed += invoice.grandTotal;
    bucket.outstandingIssued += invoice.balance;
  }
  for (const payment of monthPayments) {
    const invoice = snapshot.invoiceById.get(payment.invoiceId);
    if (invoice) getPartyBucket(invoice).received += payment.amount;
  }
  const totals = calculateFinancialTotals({ ...input, month: input.month, now });
  const reversedPayments = input.payments.filter((payment) =>
    snapshot.invoiceById.has(payment.invoiceId) &&
    Number.isSafeInteger(payment.reversedAt) &&
    istDateKey(payment.reversedAt!).startsWith(input.month)
  ).sort((a, b) => b.reversedAt! - a.reversedAt!);
  return {
    month: input.month,
    days: Array.from(dayBuckets.values()),
    billed: monthInvoices.reduce((sum, invoice) => sum + invoice.grandTotal, 0),
    received: monthPayments.reduce((sum, payment) => sum + payment.amount, 0),
    outstandingIssued: monthInvoices.reduce((sum, invoice) => sum + invoice.balance, 0),
    outstandingAll: totals.totalOutstanding,
    parties: Array.from(partyBuckets.values()).sort((a, b) => a.partyName.localeCompare(b.partyName)),
    invoices: monthInvoices.sort((a, b) => b.invoiceTime - a.invoiceTime),
    payments: monthPayments.sort((a, b) => b.receivedDate.localeCompare(a.receivedDate) || b.createdAt - a.createdAt),
    reversedPayments
  };
}
