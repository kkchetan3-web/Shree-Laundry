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
  OwnerSettings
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

  constructor() {
    super('shree-laundry');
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
  }
}

export const db = new ShreeDB();
