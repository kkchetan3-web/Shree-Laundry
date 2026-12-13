import { db } from './database';
import { hashPin } from '../lib/security';
import type { InvoiceTemplate, LaundryItem } from './types';

// The 29 cash-memo rows. Spellings are preserved EXACTLY as supplied by the
// business owner, including "Shier curtain" (row 17). Rows 24-29 are blank,
// editable slots.
export const INITIAL_CLIENT_ITEMS = ['T-shirt', 'Shirt', 'Pants'];

export const INITIAL_ITEMS: string[] = [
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
    name: 'Shree Laundry Cash Memo PDF',
    width: 595,
    height: 842,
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
  // Business profile (verified against the physical cash memo)
  const businessCount = await db.business.count();
  if (businessCount === 0) {
    await db.business.put({
      id: 'business',
      name: 'Shree Laundry',
      proprietor: 'S. M. Dhargalkar',
      address: 'Ghateshwar Nagar, Khorlim, Mapusa - Goa',
      phone: '8830563790 / 9307687779',
      updatedAt: Date.now()
    });
  }

  // One-time correction of a known proprietor-name typo from the original brief
  // ("Dargalkar" -> "Dhargalkar"). Only touches the exact misspelling.
  const biz = await db.business.get('business');
  if (biz && biz.proprietor === 'S. M. Dargalkar') {
    await db.business.update('business', { proprietor: 'S. M. Dhargalkar' });
  }

  // 29 master laundry items
  const itemCount = await db.items.count();
  if (itemCount === 0) {
    const rows: LaundryItem[] = INITIAL_ITEMS.map((description, i) => ({
      rowNumber: i + 1,
      description,
      sequence: i + 1,
      active: true
    }));
    await db.items.bulkAdd(rows);
  }

  // Client apparel lives in its own catalog; rates and applicability remain
  // per-party and are never shared with resort linen items.
  const clientItems = await db.items.where('catalog').equals('client').toArray();
  if (clientItems.length === 0) {
    await db.items.bulkAdd(INITIAL_CLIENT_ITEMS.map((description, i) => ({
      catalog: 'client' as const,
      rowNumber: i + 1,
      description,
      sequence: i + 1,
      active: true
    })));
  }
  const parties = await db.parties.toArray();
  for (const party of parties) {
    const catalogItems = (await db.items.toArray()).filter(
      (item) => item.active && (item.catalog ?? 'resort') === party.type
    );
    for (const item of catalogItems) {
      const existing = await db.partyItems.where('[partyId+itemId]').equals([party.id!, item.id!]).first();
      if (!existing) await db.partyItems.add({ partyId: party.id!, itemId: item.id!, applicable: true });
    }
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

  // Migrate old image-positioned templates to the supplied PDF cash memo.
  // Its row and column positions are fixed from the source document.
  const tpl = await db.templates.get('default');
  if (!tpl || tpl.name !== 'Shree Laundry Cash Memo PDF' || tpl.imageData) {
    await db.templates.put(defaultTemplate());
  }
}
