import { db } from './database';
import { hashPin } from '../lib/security';
import type { InvoiceTemplate, LaundryItem, TemplateField } from './types';

// The 29 cash-memo rows. Spellings are preserved EXACTLY as supplied by the
// business owner, including "Shier curtain" (row 17). Rows 24-29 are blank,
// editable slots.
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
  // these by dragging in Owner → Invoice Template. On the photo the business
  // name is already printed, so we only overlay the variable fields.
  const fields: TemplateField[] = img
    ? [
        // Positions estimated from the text coordinates in the supplied PDF.
        // Owner → Invoice Template remains available for final visual adjustment.
        { key: 'invoiceNumber', x: 0.14, y: 0.141, size: 15, align: 'left' },
        { key: 'date', x: 0.97, y: 0.141, size: 14, align: 'right' },
        { key: 'partyName', x: 0.12, y: 0.164, size: 15, align: 'left' },
        { key: 'time', x: 0.97, y: 0.164, size: 12, align: 'right' },
        { key: 'grandTotal', x: 0.96, y: 0.849, size: 19, align: 'right' }
      ]
    : [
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
      itemsBox: {
        x: 0.075,
        y: 0.202,
        w: 0.9,
        rowH: 0.0219,
        fontSize: 13,
        useMemoRows: true
      },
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
  } else {
    // Correct the initial bundled-template coordinates on existing installs,
    // but leave any owner-adjusted template untouched.
    const tpl = await db.templates.get('default');
    const partyField = tpl?.fields.find((field) => field.key === 'partyName');
    if (
      tpl?.name === 'Cash Memo Template' &&
      tpl.imageData &&
      tpl.itemsBox?.y === 0.42 &&
      tpl.itemsBox?.rowH === 0.035 &&
      partyField?.x === 0.12 &&
      partyField?.y === 0.22
    ) {
      const corrected = defaultTemplate({
        imageData: tpl.imageData,
        width: tpl.width,
        height: tpl.height
      });
      await db.templates.put({ ...corrected, updatedAt: Date.now() });
    }
  }
}
