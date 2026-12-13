// ---------------------------------------------------------------------------
// Shree Laundry - database types
// All monetary values are stored as INTEGER PAISE (1 rupee = 100 paise) to
// avoid floating-point rounding errors. Display with formatINR().
// ---------------------------------------------------------------------------

export type PartyType = 'resort' | 'client';
export type ActiveStatus = 'active' | 'inactive';
export type InvoiceStatus = 'confirmed' | 'cancelled';
export type ItemCatalog = PartyType;

export interface Business {
  id: string; // always 'business' (single record)
  name: string;
  proprietor: string;
  address?: string;
  phone?: string;
  updatedAt: number;
}

export interface Party {
  id?: number;
  type: PartyType;
  name: string;
  contactPerson?: string;
  mobile?: string;
  address?: string;
  notes?: string;
  status: ActiveStatus;
  createdAt: number;
}

export interface LaundryItem {
  id?: number;
  catalog?: ItemCatalog; // Missing values in legacy backups/databases mean resort.
  rowNumber: number; // 1..29 (cash memo row)
  description: string; // '' for the 6 blank editable rows
  sequence: number; // display order
  active: boolean;
}

export interface PartyItem {
  id?: number;
  partyId: number;
  itemId: number;
  applicable: boolean; // is this item shown for this party?
}

export interface Rate {
  id?: number;
  partyId: number;
  itemId: number;
  rate: number; // paise
  status: ActiveStatus;
  updatedAt: number;
}

export interface Invoice {
  id?: number;
  invoiceNumber: string; // manual, as printed on physical cash memo
  partyId: number;
  invoiceTime: number; // epoch ms (UTC); displayed in IST
  totalQuantity: number;
  grandTotal: number; // paise
  status: InvoiceStatus;
  createdAt: number;
  deletedAt?: number; // Soft-deleted invoices remain in the recycle bin with their item/payment history intact.
}

// Line-item snapshot. description & rate are FROZEN at confirmation time so
// later master-data changes never alter historical invoices.
export interface InvoiceItem {
  id?: number;
  invoiceId: number;
  itemId: number;
  description: string;
  quantity: number;
  rate: number; // paise (historical)
  amount: number; // paise (historical)
  sequence: number;
  rowNumber?: number; // fixed printed row on the physical cash memo
}

// A payment is a recorded receipt. A reversal is retained as metadata for audit,
// and the unique requestId prevents duplicate receipts without blocking legitimate instalments.
export interface InvoicePayment {
  id?: number;
  invoiceId: number;
  requestId: string;
  amount: number; // paise
  receivedDate: string; // YYYY-MM-DD in Asia/Kolkata
  createdAt: number;
  checklistEntry?: boolean; // Set only for full-balance receipts created by the paid checklist; older receipts omit it.
  reversedAt?: number; // Reversal timestamp; retained for audit but excluded from all financial totals.
}

export interface MonthlyBill {
  id?: number;
  partyId: number;
  month: string; // YYYY-MM in IST
  createdAt: number;
  totalAmount: number;
}

export interface MonthlyBillItem {
  id?: number;
  billId: number;
  itemId: number;
  rowNumber?: number; // physical row on the supplied 29-row landscape sheet
  description: string;
  sequence: number;
  dailyQuantities: number[]; // indexes 0–30 represent dates 1–31
  totalQuantity: number;
  rate: number;
  amount: number;
}

export interface TemplateField {
  key: string;
  x: number; // fraction 0..1 of template width
  y: number; // fraction 0..1 of template height
  size: number; // font size in px at base width
  align: 'left' | 'center' | 'right';
}

// Legacy image-template settings retained only for old backup compatibility.
export interface ItemsBox {
  x: number; // fraction
  y: number; // fraction (top of first row)
  w: number; // fraction width
  rowH: number; // fraction per row
  fontSize: number; // px at base width
  useMemoRows?: boolean; // align data to fixed rows on the printed 29-row cash memo
}

export interface InvoiceTemplate {
  id: string; // 'default'
  name: string;
  imageData?: string; // legacy field; invoice output now uses the bundled PDF
  width: number;
  height: number;
  fields: TemplateField[];
  itemsBox?: ItemsBox;
  updatedAt: number;
}

export interface OwnerSettings {
  id: string; // 'settings'
  pinHash: string; // SHA-256 of PIN (never the raw PIN)
  defaultPinWarning: boolean;
  updatedAt: number;
}

// A billing row shown on the billing screen (item + its rate for this party).
export interface BillingRow {
  item: LaundryItem;
  applicable: boolean;
  rate: number | null; // paise, or null if not set
  rateStatus: ActiveStatus | null;
}
