import { db } from './database';
import { hashPin } from '../lib/security';
import type { InvoiceTemplate, LaundryItem, TemplateField } from './types';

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

// Load the bundled physical cash-memo photo (public/cashmemo.jpg) as the
// default invoice background. The owner can reposition fields in the Owner
// section; until then we use sensible default label positions.
async function loadCashMemoImage(): Promise<{
  imageData: string;
  width: number;
  height: number;
} | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}cashmemo.jpg`);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const bmp = await createImageBitmap(blob);
    return { imageData: dataUrl, width: bmp.width, height: bmp.height };
  } catch {
    return null;
  }
}

function defaultTemplate(img?: {
  imageData: string;
  width: number;
  height: number;
} | null): InvoiceTemplate {
  // Default label positions (fractions of the image). The owner fine-tunes
  // these by dragging in Owner → Invoice Template.
  const fields: TemplateField[] = [
    { key: 'businessName', x: 0.5, y: 0.06, size: 34, align: 'center' },
    { key: 'partyName', x: 0.08, y: 0.16, size: 20, align: 'left' },
    { key: 'invoiceNumber', x: 0.85, y: 0.2, size: 18, align: 'right' },
    { key: 'date', x: 0.85, y: 0.24, size: 16, align: 'right' },
    { key: 'time', x: 0.85, y: 0.27, size: 16, align: 'right' },
    { key: 'grandTotal', x: 0.82, y: 0.9, size: 26, align: 'right' }
  ];
  if (img) {
    return {
      id: 'default',
      name: 'Cash Memo Template',
      imageData: img.imageData,
      width: img.width,
      height: img.height,
      fields,
      itemsBox: { x: 0.08, y: 0.42, w: 0.84, rowH: 0.035, fontSize: 15 },
      updatedAt: Date.now()
    };
  }
  // Fallback: clean built-in cash-memo layout (no photo).
  return {
    id: 'default',
    name: 'Default Cash Memo',
    width: 800,
    height: 1130,
    fields,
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

  // Default invoice template (uses the real cash-memo photo if available)
  const tplCount = await db.templates.count();
  if (tplCount === 0) {
    const img = await loadCashMemoImage();
    await db.templates.put(defaultTemplate(img));
  }
}
