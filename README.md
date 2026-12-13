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
| PDF | **pdf-lib + supplied cash-memo PDF** | Keeps the original PDF artwork and fills its printed fields |
| Preview / Image | **PDF.js + HTML Canvas** | Renders that same PDF and row-aligned invoice data for preview or PNG sharing |
| Sharing | **Web Share API + Capacitor Share** | Browser share sheet; Android APK uses native Android sharing |
| Offline / Install | **PWA + Capacitor Android** | PWA installs from a browser; APK bundles the app for offline launch |
| Android packaging | **Capacitor 8** | Packages the existing React/Vite app in an Android WebView; no rewrite or hosted backend |
| Hosting | **Vercel** (static) | Optional static hosting; the app itself runs 100% on the device |

The app is **fully client-side**: no server, no account, no paid cloud. All records live in the
browser/WebView's local IndexedDB. Cloud sync is intentionally **off** by default.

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
- **PDF + Image generation** using the supplied one-page cash-memo PDF. Invoice number, date,
  recipient, each row's rate/quantity/amount, and grand total are placed in the PDF's printed
  fields and 29 fixed item rows.
- **WhatsApp sharing** via the native share sheet.
- **Owner section** (PIN protected): business profile, party/item/rate management, cash-memo PDF
  information, and **backup / restore / CSV export**.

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
    security.ts            Random-salt PBKDF2 PIN verifier with legacy hash migration
    money.ts               Paise <-> rupees, Indian currency formatting
    time.ts                IST date/time formatting
    dbHelpers.ts           Billing rows, atomic invoice creation, backup/restore
    cashMemoPdf.ts         Fill the supplied PDF and render its aligned preview
    invoiceRender.ts       Preview adapter for the same PDF-backed cash memo
    pdf.ts / image.ts      PDF & PNG export adapters
public/cashmemo.pdf        Supplied one-page cash-memo template
    share.ts               Capacitor Android sharing + browser Web Share/download fallback
capacitor.config.ts        Capacitor app ID, name and dist/ web asset folder
android/                   Capacitor-generated Android Studio project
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

Prerequisites: **Node.js 22+** (Vite development and Capacitor Android tooling).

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

## Android APK (test build)

The Android wrapper is **Capacitor 8** and loads the same `dist/` React app locally in an
Android WebView. It does not use a hosted web URL. The debug APK bundles the app assets,
including the memo template, and uses local IndexedDB for its records.

To build locally, install **JDK 21** and Android SDK **API 36 / Build Tools 36.0.0**, then run:

```bash
npm ci
npm run android:debug
```

The installable file is `android/app/build/outputs/apk/debug/app-debug.apk`. Gradle signs this
**debug/test APK** with its automatically generated debug key; no signing key is committed.
It is intended for device testing, not Google Play publication. No Android runtime permissions
for camera, contacts, location, or storage are requested; Capacitor's generated manifest has
only the standard `INTERNET` permission for the WebView platform.

A GitHub Actions workflow named **Android debug APK** builds on pushes to the session branch
and can also be run manually. In GitHub, open **Actions → Android debug APK → Run workflow**;
when complete, download the `Shree-Laundry-debug-APK-<commit>` artifact. The artifact contains
`app-debug.apk` and is retained for 30 days. No Release is created.

The Android app's IndexedDB is private to its app/WebView storage and persists across normal
restarts. A later CI debug APK may be signed with a different temporary debug key, so Android
can require uninstalling the older APK before installing the new one. **Uninstalling or clearing
app data can delete records**; export and keep a backup before reinstalling or changing devices.
The APK starts with empty local records and does not import data from the browser/PWA or another
device. Sharing invokes Android's native share sheet; selecting WhatsApp and delivery must be
confirmed on the actual phone.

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
4. No template setup is needed. Invoice output uses the supplied PDF with fixed row and column
   positions.

---

## Backup & restore

In **Owner → Data Management**:
- **Download Backup** — full JSON copy of all data.
- **Restore** — replace all data from a backup (with confirmation).
- **Export Invoices (CSV)** — spreadsheet of every invoice line.

Keep backups on a separate device/storage.

---

## Known limitations

- Android native sharing is packaged with Capacitor Share, but it still requires physical
  Android/WhatsApp verification. Browser/PWA sharing uses Web Share when supported and otherwise
  downloads the file.
- Cloud synchronisation is intentionally disabled; use backup/restore to move data between
  devices.
- Invoice output uses the supplied PDF's fixed layout; the owner should still compare the first
  printed invoice against the physical memo before issuing it.

---

## Status / roadmap

Phases 1–6 are implemented and functional. Phase 7 (final field testing across devices) is
recommended before production daily use.
