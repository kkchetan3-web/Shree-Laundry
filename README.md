# Shree Laundry

A minimal, mobile-first **laundry billing & invoicing** application for **Shree Laundry**
(Proprietor: **S. M. Dhargalkar**, Ghateshwar Nagar, Khorlim, Mapusa – Goa).

It digitises the existing physical cash-memo billing process: the proprietor selects a
resort/client, enters laundry quantities with large +/− buttons, sees totals auto-calculate,
types the physical invoice number, confirms the invoice, and shares it as a **PDF or image
through WhatsApp**.

---

## Technology stack

| Area | Choice | Why |
|---|---|---|
| Language / UI | **React + TypeScript** | Clean, maintainable, large touch-friendly components |
| Build tool | **Vite** | Fast dev server & small production bundle |
| Storage | **IndexedDB** (via **Dexie**) | Persistent local database — survives restarts, not temporary storage |
| Money math | **Integer paise** (1 ₹ = 100 paise) | No floating-point rounding errors |
| PDF | **jsPDF** | Print-quality PDF from the invoice canvas |
| Image | **HTML Canvas** | High-resolution PNG, matches the cash-memo template |
| Sharing | **Web Share API** | Native Android share sheet → WhatsApp |
| Offline / Install | **PWA** (service worker) | Works offline, installs on the home screen |
| Hosting | **Vercel** (static) | Zero recurring cost; the app itself runs 100% on the device |

The app is **fully client-side**: no server, no account, no paid cloud. All data lives on the
device. Cloud sync is intentionally **off** by default.

---

## Features implemented

- **Home directory** — searchable list of resorts & clients; large Add buttons.
- **Resort / Client management** — add, edit, deactivate (no destructive deletion of records
  that have invoices).
- **29-row master item database** — first 23 pre-filled with the exact cash-memo spellings
  (including “Shier curtain”), rows 24–29 are editable blanks. Order preserved.
- **Per-party item applicability** — choose which items apply to each resort/client.
- **Per-party rates** — different rates for the same item across resorts/clients.
- **Billing screen** — +/− quantity steppers, manual entry, live per-item & grand totals,
  total-pieces indicator, “rate not set” warnings that block confirmation.
- **Manual invoice numbers** — typed as on the physical cash memo, with duplicate detection.
- **Automatic date/time** — captured in IST (Asia/Kolkata), stored as UTC so it stays correct
  if the device timezone changes.
- **Atomic invoice save** — invoice + line items saved in one transaction; partial invoices
  can never be left behind.
- **Historical snapshots** — each invoice stores the item description & rate *as they were at
  confirmation time*, so later edits never change past invoices.
- **Invoice history** per party.
- **PDF + Image generation** from a reusable template (built-in cash-memo layout, or your
  uploaded cash-memo photo with drag-to-position fields).
- **WhatsApp sharing** via the native share sheet.
- **Owner section** (PIN protected): business profile, party/item/rate management, template
  editor, and **backup / restore / CSV export**.

---

## Project structure

```
src/
  main.tsx                 App entry + PWA registration + first-run seed
  App.tsx                  Routes
  db/
    types.ts               Database entity types
    database.ts            Dexie schema
    seed.ts                First-run seed (business, 29 items, owner PIN, default template)
  lib/
    security.ts            Salted SHA-256 PIN hashing (never stores raw PIN)
    money.ts               Paise <-> rupees, Indian currency formatting
    time.ts                IST date/time formatting
    dbHelpers.ts           Billing rows, atomic invoice creation, backup/restore
    invoiceRender.ts       Canvas invoice renderer (default + uploaded template)
    pdf.ts / image.ts      PDF & PNG generation
    share.ts               Native share / WhatsApp fallback
  context/
    OwnerContext.tsx       Owner PIN auth (session-scoped)
    ToastContext.tsx       Success/error messages
  components/
    ui.tsx                 Button, Card, Field, Modal, Stepper, etc.
    PartyForm.tsx          Reusable add/edit party form
  pages/
    Home.tsx               Directory + search + add
    PartyDetail.tsx        Billing interface + history
    InvoiceConfirm.tsx     Verify & confirm
    InvoiceView.tsx        Preview + share PDF/image
    owner/                 Owner section screens
```

---

## Getting started (development)

Prerequisites: **Node.js 18+**.

```bash
npm install
npm run dev        # starts Vite dev server on http://localhost:5173
```

The app seeds itself on first load (business profile, 29 items, default owner PIN `1234`).

### Build & preview

```bash
npm run build      # type-check + production build into dist/
npm run preview    # serve the built app
```

---

## Deploy to Vercel

The production build is a static site — deploy `dist/` to Vercel with zero configuration:

1. Push this repo to GitHub.
2. In Vercel, import the repository.
3. Framework preset: **Vite** (build command `npm run build`, output `dist`).
4. Deploy. The PWA (offline + installable) works as-is.

Because all data is on-device, there is **no server/database to provision**.

---

## Database & data model

Entities (IndexedDB tables): `business`, `parties` (resorts + clients in one table with a
`type` flag), `items` (29 cash-memo rows), `partyItems` (applicability), `rates`
(per party × item), `invoices`, `invoiceItems` (snapshots), `templates`, `settings`.

All monetary values are stored as **integer paise**.

---

## Owner setup

1. Open **Owner** (top-right of home). Default PIN is **1234**.
2. Change the PIN in **Business Profile → Change Owner PIN**.
3. Add your resorts/clients, configure items & rates.
4. (Optional) Upload your physical cash-memo image in **Invoice Template** and drag the field
   labels to position them, then **Save Template**.

---

## Backup & restore

In **Owner → Data Management**:
- **Download Backup** — full JSON copy of all data.
- **Restore** — replace all data from a backup (with confirmation).
- **Export Invoices (CSV)** — spreadsheet of every invoice line.

Keep backups on a separate device/storage.

---

## Known limitations

- File sharing to WhatsApp via the share sheet works on **Android Chrome** (the target
  device). On iPhone Safari, file sharing can be limited; the file is downloaded instead so it
  can be shared manually.
- Cloud synchronisation is intentionally disabled; use backup/restore to move data between
  devices.
- The physical cash-memo image is matched automatically once uploaded; until then a clean
  built-in cash-memo layout is used.

---

## Status / roadmap

Phases 1–6 are implemented and functional. Phase 7 (final field testing across devices) is
recommended before production daily use.
