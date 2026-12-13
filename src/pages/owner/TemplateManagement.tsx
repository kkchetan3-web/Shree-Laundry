import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { Button } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { InvoiceTemplate, TemplateField, ItemsBox } from '../../db/types';

const FIELD_DEFS = [
  { key: 'businessName', label: 'Business Name' },
  { key: 'invoiceNumber', label: 'Invoice Number' },
  { key: 'partyName', label: 'Resort / Client' },
  { key: 'date', label: 'Date' },
  { key: 'time', label: 'Time' },
  { key: 'grandTotal', label: 'Grand Total' }
];

const DEFAULT_FIELDS: TemplateField[] = [
  { key: 'businessName', x: 0.5, y: 0.04, size: 30, align: 'center' },
  { key: 'partyName', x: 0.1, y: 0.14, size: 18, align: 'left' },
  { key: 'invoiceNumber', x: 0.85, y: 0.16, size: 16, align: 'right' },
  { key: 'date', x: 0.85, y: 0.185, size: 14, align: 'right' },
  { key: 'time', x: 0.85, y: 0.21, size: 14, align: 'right' },
  { key: 'grandTotal', x: 0.85, y: 0.9, size: 22, align: 'right' }
];

const DEFAULT_BOX: ItemsBox = {
  x: 0.08,
  y: 0.4,
  w: 0.84,
  rowH: 0.035,
  fontSize: 14,
  useMemoRows: false
};

export default function TemplateManagement() {
  const toast = useToast();
  const existing = useLiveQuery(() => db.templates.get('default'), []);

  const [imageData, setImageData] = useState<string | undefined>(undefined);
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(1130);
  const [fields, setFields] = useState<TemplateField[]>(DEFAULT_FIELDS);
  const [itemsBox, setItemsBox] = useState<ItemsBox>(DEFAULT_BOX);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (existing && !loaded) {
      setImageData(existing.imageData);
      setWidth(existing.width);
      setHeight(existing.height);
      setFields(existing.fields?.length ? existing.fields : DEFAULT_FIELDS);
      setItemsBox(existing.itemsBox ?? DEFAULT_BOX);
      setLoaded(true);
    }
  }, [existing, loaded]);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragKey = useRef<string | null>(null);

  const onPointerDown = (key: string) => (e: React.PointerEvent) => {
    dragKey.current = key;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragKey.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setFields((fs) => fs.map((f) => (f.key === dragKey.current ? { ...f, x, y } : f)));
  };
  const onPointerUp = () => {
    dragKey.current = null;
  };

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.show('Choose a JPEG, PNG, or WebP image under 10 MB.', 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = reader.result as string;
      const img = new Image();
      img.onload = () => {
        setImageData(data);
        setWidth(img.naturalWidth);
        setHeight(img.naturalHeight);
        toast.show('Template image loaded. Drag the field labels to position them.', 'info');
      };
      img.onerror = () => {
        toast.show('That image could not be read. Try a different file.', 'error');
        e.target.value = '';
      };
      img.src = data;
    };
    reader.onerror = () => {
      toast.show('That image could not be read. Try a different file.', 'error');
      e.target.value = '';
    };
    reader.readAsDataURL(file);
  };

  const useDefault = () => {
    setImageData(undefined);
    toast.show('Switched to the built-in cash-memo layout.', 'info');
  };

  const setField = (key: string, patch: Partial<TemplateField>) =>
    setFields((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f)));

  const save = async () => {
    const tpl: InvoiceTemplate = {
      id: 'default',
      name: 'Cash Memo Template',
      imageData,
      width,
      height,
      fields,
      itemsBox,
      updatedAt: Date.now()
    };
    await db.templates.put(tpl);
    toast.show('Template saved.', 'success');
  };

  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Invoice Template</h1>
        <p className="muted">Upload your cash-memo image and position fields</p>
      </div>

      <div className="template-controls">
        <label className="btn btn-secondary">
          Upload Cash Memo Image
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onUpload} hidden />
        </label>
        <Button variant="ghost" onClick={useDefault}>
          Use Built-in Layout
        </Button>
      </div>

      <div className="template-preview-wrap">
        <div
          className="template-preview"
          ref={containerRef}
          style={{ aspectRatio: `${width} / ${height}` }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {imageData ? (
            <img src={imageData} alt="template" className="template-bg" />
          ) : (
            <div className="template-placeholder">Built-in cash-memo layout</div>
          )}
          <div
            className="items-box-marker"
            style={{
              left: `${itemsBox.x * 100}%`,
              top: `${itemsBox.y * 100}%`,
              width: `${itemsBox.w * 100}%`,
              height: `${Math.min(100, itemsBox.rowH * 29 * 100)}%`
            }}
          >
            Item rows
          </div>
          {fields.map((f) => {
            const def = FIELD_DEFS.find((d) => d.key === f.key);
            return (
              <div
                key={f.key}
                className="field-marker"
                style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%` }}
                onPointerDown={onPointerDown(f.key)}
              >
                {def?.label}
              </div>
            );
          })}
        </div>
        <p className="hint">Drag each label to the matching place on the memo.</p>
      </div>

      <section className="section">
        <h2 className="section-title">Field Settings</h2>
        <div className="field-settings">
          {fields.map((f) => {
            const def = FIELD_DEFS.find((d) => d.key === f.key);
            return (
              <div className="field-setting-row" key={f.key}>
                <span className="field-setting-label">{def?.label}</span>
                <select
                  className="field-input"
                  value={f.align}
                  onChange={(e) => setField(f.key, { align: e.target.value as any })}
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
                <input
                  className="field-input field-setting-size"
                  type="number"
                  value={f.size}
                  onChange={(e) => setField(f.key, { size: Number(e.target.value) })}
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">Item Table Area (for uploaded image)</h2>
        <p className="hint">
          Where the item list is printed, as percentages of the image. Leave as-is for the
          built-in layout.
        </p>
        <div className="box-grid">
          <label className="box-field">
            <span>Use the printed 29-row memo positions</span>
            <input
              type="checkbox"
              checked={itemsBox.useMemoRows ?? false}
              onChange={(e) => setItemsBox((b) => ({ ...b, useMemoRows: e.target.checked }))}
            />
          </label>
          {(['x', 'y', 'w', 'rowH'] as const).map((k) => (
            <label key={k} className="box-field">
              {k} (%)
              <input
                className="field-input"
                type="number"
                step="0.5"
                value={Math.round((itemsBox as any)[k] * 1000) / 10}
                onChange={(e) =>
                  setItemsBox((b) => ({ ...b, [k]: Number(e.target.value) / 100 }))
                }
              />
            </label>
          ))}
          <label className="box-field">
            Font (px)
            <input
              className="field-input"
              type="number"
              value={itemsBox.fontSize}
              onChange={(e) => setItemsBox((b) => ({ ...b, fontSize: Number(e.target.value) }))}
            />
          </label>
        </div>
      </section>

      <div style={{ padding: 16 }}>
        <Button full large onClick={save}>
          Save Template
        </Button>
      </div>
    </div>
  );
}
