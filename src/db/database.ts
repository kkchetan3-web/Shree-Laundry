import Dexie, { type Table } from 'dexie';
import type {
  Business,
  Party,
  LaundryItem,
  PartyItem,
  Rate,
  Invoice,
  InvoiceItem,
  InvoiceTemplate,
  OwnerSettings,
  MonthlyBill,
  MonthlyBillItem,
  InvoicePayment
} from './types';

export class ShreeDB extends Dexie {
  business!: Table<Business, string>;
  parties!: Table<Party, number>;
  items!: Table<LaundryItem, number>;
  partyItems!: Table<PartyItem, number>;
  rates!: Table<Rate, number>;
  invoices!: Table<Invoice, number>;
  invoiceItems!: Table<InvoiceItem, number>;
  templates!: Table<InvoiceTemplate, string>;
  settings!: Table<OwnerSettings, string>;
  monthlyBills!: Table<MonthlyBill, number>;
  monthlyBillItems!: Table<MonthlyBillItem, number>;
  payments!: Table<InvoicePayment, number>;

  constructor(databaseName = 'shree-laundry') {
    super(databaseName);
    this.version(1).stores({
      business: 'id',
      parties: '++id, type, status, name',
      items: '++id, rowNumber, sequence, active',
      partyItems: '++id, partyId, itemId, [partyId+itemId]',
      rates: '++id, partyId, itemId, [partyId+itemId]',
      invoices: '++id, invoiceNumber, partyId, status, invoiceTime',
      invoiceItems: '++id, invoiceId, itemId',
      templates: 'id',
      settings: 'id'
    });
    this.version(2)
      .stores({
        business: 'id',
        parties: '++id, type, status, name',
        items: '++id, catalog, rowNumber, sequence, active',
        partyItems: '++id, partyId, itemId, [partyId+itemId]',
        rates: '++id, partyId, itemId, [partyId+itemId]',
        invoices: '++id, invoiceNumber, partyId, status, invoiceTime',
        invoiceItems: '++id, invoiceId, itemId',
        templates: 'id',
        settings: 'id',
        monthlyBills: '++id, partyId, month, createdAt',
        monthlyBillItems: '++id, billId, itemId'
      })
      .upgrade(async (tx) => {
        await tx.table('items').toCollection().modify((item: LaundryItem) => {
          item.catalog = 'resort';
        });
      });
    this.version(3).stores({
      business: 'id',
      parties: '++id, type, status, name',
      items: '++id, catalog, rowNumber, sequence, active',
      partyItems: '++id, partyId, itemId, [partyId+itemId]',
      rates: '++id, partyId, itemId, [partyId+itemId]',
      invoices: '++id, invoiceNumber, partyId, status, invoiceTime',
      invoiceItems: '++id, invoiceId, itemId',
      templates: 'id',
      settings: 'id',
      monthlyBills: '++id, partyId, month, createdAt',
      monthlyBillItems: '++id, billId, itemId',
      payments: '++id, &requestId, invoiceId, receivedDate'
    });
    this.version(4).stores({
      business: 'id',
      parties: '++id, type, status, name',
      items: '++id, catalog, rowNumber, sequence, active',
      partyItems: '++id, partyId, itemId, [partyId+itemId]',
      rates: '++id, partyId, itemId, [partyId+itemId]',
      invoices: '++id, &[partyId+invoiceNumber], invoiceNumber, partyId, status, invoiceTime',
      invoiceItems: '++id, invoiceId, itemId',
      templates: 'id',
      settings: 'id',
      monthlyBills: '++id, partyId, month, createdAt',
      monthlyBillItems: '++id, billId, itemId',
      payments: '++id, &requestId, invoiceId, receivedDate'
    });
  }
}

export const db = new ShreeDB();
