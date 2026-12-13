import { db } from './database';
import { hashPin } from '../lib/security';
import type { InvoiceTemplate, LaundryItem } from './types';

// The 29 cash-memo rows. Spellings are preserved EXACTLY as supplied by the
// business owner, including "Shier curtain" (row 17). Rows 24-29 are blank,
// editable slots.
const ITEM_DESCRIPTIONS: string[] = [
  'Duvet cover single',
  'Duvet cover double',
  'Bedsheet single',
  'Bedsheet double',
  'Bath towel',
  'Pool towel',
  'Hand towel',
  'Face towel',
  'Pillow cover',
  'Bath mat',
  'Foot mat',
  'Bed Cover',
  'Duvet',
  'Blanket single',
  'Blanket double',
  'Shower curtain',
  'Shier curtain',
  'Heavy curtain',
  'Cushion cover',
  'Tablet cloth single',
  'Table cloth double',
  'Duster',
  'Uniform',
  '', // 24
  '', // 25
  '', // 26
  '', // 27
  '', // 28
  '' // 29
];

function defaultTemplate(): InvoiceTemplate {
  return {
    id: 'default',
    name: 'Default Cash Memo',
    // No image yet: the renderer draws a clean cash-memo layout automatically.
    width: 800,
    height: 1130,
    fields: [],
    updatedAt: Date.now()
  };
}

let seedPromise: Promise<void> | null = null;

export function ensureSeed(): Promise<void> {
  if (!seedPromise) seedPromise = runSeed();
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // Business profile
  const businessCount = await db.business.count();
  if (businessCount === 0) {
    await db.business.put({
      id: 'business',
      name: 'Shree Laundry',
      proprietor: 'S. M. Dargalkar',
      updatedAt: Date.now()
    });
  }

  // 29 master laundry items
  const itemCount = await db.items.count();
  if (itemCount === 0) {
    const rows: LaundryItem[] = ITEM_DESCRIPTIONS.map((description, i) => ({
      rowNumber: i + 1,
      description,
      sequence: i + 1,
      active: true
    }));
    await db.items.bulkAdd(rows);
  }

  // Owner settings (default PIN 1234, must be changed by owner)
  const settingsCount = await db.settings.count();
  if (settingsCount === 0) {
    const pinHash = await hashPin('1234');
    await db.settings.put({
      id: 'settings',
      pinHash,
      defaultPinWarning: true,
      updatedAt: Date.now()
    });
  }

  // Default invoice template
  const tplCount = await db.templates.count();
  if (tplCount === 0) {
    await db.templates.put(defaultTemplate());
  }
}
