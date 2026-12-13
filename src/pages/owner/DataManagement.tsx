import { Link } from 'react-router-dom';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { exportBackup, restoreBackup, validateBackupData } from '../../lib/dbHelpers';
import { db } from '../../db/database';
import { formatIST } from '../../lib/time';

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DataManagement() {
  const toast = useToast();

  const backup = async () => {
    const data = await exportBackup();
    const stamp = new Date().toISOString().slice(0, 10);
    download(`shree-laundry-backup-${stamp}.json`, JSON.stringify(data, null, 2), 'application/json');
    toast.show('Backup downloaded. Keep it in a safe place.', 'success');
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) {
      toast.show('Backup file is too large (maximum 30 MB).', 'error');
      e.target.value = '';
      return;
    }
    try {
      const data: unknown = JSON.parse(await file.text());
      if (!validateBackupData(data)) {
        toast.show('Invalid or incomplete backup file.', 'error');
        return;
      }
      if (!window.confirm('This will replace ALL current data. Continue?')) return;
      await restoreBackup(data);
      toast.show('Backup restored successfully.', 'success');
    } catch {
      toast.show('Could not read the backup file.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const exportCsv = async () => {
    const invoices = await db.invoices.toArray();
    const lines = await db.invoiceItems.toArray();
    const parties = await db.parties.toArray();
    const pmap = new Map(parties.map((p) => [p.id, p.name]));
    const lineMap = new Map<number, (typeof lines)[number][]>();
    lines.forEach((l) => {
      const arr = lineMap.get(l.invoiceId) || [];
      arr.push(l);
      lineMap.set(l.invoiceId, arr);
    });
    const rows = [['InvoiceNo', 'Party', 'Date', 'Item', 'Qty', 'Rate', 'Amount']];
    for (const inv of invoices) {
      const ist = formatIST(inv.invoiceTime);
      const arr = lineMap.get(inv.id!) || [];
      arr.forEach((l) => {
        rows.push([
          inv.invoiceNumber,
          pmap.get(inv.partyId) ?? '',
          ist.date,
          l.description,
          String(l.quantity),
          (l.rate / 100).toFixed(2),
          (l.amount / 100).toFixed(2)
        ]);
      });
    }
    const csv = rows
      .map((r) =>
        r
          .map((c) => {
            const value = String(c);
            // Prevent spreadsheet formula execution when user-supplied names or
            // descriptions begin with formula markers (including after spaces).
            const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value;
            return `"${safe.replace(/"/g, '""')}"`;
          })
          .join(',')
      )
      .join('\n');
    const stamp = new Date().toISOString().slice(0, 10);
    download(`shree-laundry-invoices-${stamp}.csv`, csv, 'text/csv');
    toast.show('Invoices exported as CSV.', 'success');
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Data Management</h1>
      </div>

      <section className="section">
        <h2 className="section-title">Backup</h2>
        <p className="muted">Save a full copy of your data to a file.</p>
        <div className="warning-box">
          The backup is not encrypted. It contains business and customer records, invoices,
          the cash-memo template, monthly sheets, and the owner PIN verifier. Store it privately; do not share
          it or upload it to a public service.
        </div>
        <Button full onClick={backup}>
          Download Backup
        </Button>
      </section>

      <section className="section">
        <h2 className="section-title">Restore</h2>
        <p className="muted">Replace all data from a previously downloaded backup.</p>
        <label className="btn btn-secondary btn-full">
          Choose Backup File
          <input type="file" accept="application/json" onChange={restore} hidden />
        </label>
      </section>

      <section className="section">
        <h2 className="section-title">Export Invoices</h2>
        <p className="muted">Export all invoices to a spreadsheet (CSV) file.</p>
        <Button full onClick={exportCsv}>
          Export Invoices (CSV)
        </Button>
      </section>
    </div>
  );
}
