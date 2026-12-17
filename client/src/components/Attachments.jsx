import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Modal, formatDate } from './ui.jsx';
import { tr } from '../i18n.js';

export const human = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const ext = (name) => (name.includes('.') ? name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE');

/** Attachments section for the issue view: drag & drop or browse, thumbnails, preview, download, delete. */
export default function Attachments({ issueKey, onChange, openRef, updated }) {
  const { user, toast } = useApp();
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const input = useRef(null);

  const load = useCallback(() => api.attachments(issueKey).then(setItems), [issueKey]);
  useEffect(() => { load(); }, [load, updated]);
  if (openRef) openRef.current = () => input.current?.click();

  const upload = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      await api.uploadAttachments(issueKey, files);
      toast(tr("{0} file{1} attached", [files.length, files.length === 1 ? '' : 's']), 'success');
      load(); onChange?.();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const remove = async (a) => {
    if (!confirm(tr("Delete {0}?", [a.filename]))) return;
    try { await api.deleteAttachment(a.id); load(); onChange?.(); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <section
      className={`attachments ${over ? 'drag-over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); } }}>
      <div className="section-head">
        <h3>{tr("Attachments")} {items?.length ? <span className="muted small">({items.length})</span> : null}</h3>
        <button className="btn btn-subtle" onClick={() => input.current.click()} disabled={busy} title={tr("Upload files to this issue")} aria-label={tr("Upload attachments")}><Upload size={15} /> {busy ? tr("Uploading…") : tr("Upload")}</button>
        <input ref={input} type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </div>
      {items && items.length === 0 && (
        <div className="drop-hint muted small" onClick={() => input.current.click()}>{tr("Drop files to attach, or")} <span className="link-btn">{tr("browse")}</span>.</div>
      )}
      {items?.length > 0 && (
        <div className="attachment-grid">
          {items.map((a) => (
            <div key={a.id} className="attachment">
              <button className="attachment-thumb" onClick={() => (a.thumbnail ? setPreview(a) : download(a))} title={a.thumbnail ? tr("Preview") : tr("Download")}>
                {a.thumbnail ? <AuthImage src={a.thumbnail} alt={a.filename} /> : <span className="file-badge">{ext(a.filename)}</span>}
              </button>
              <div className="attachment-meta">
                <div className="attachment-name" title={a.filename}>{a.filename}</div>
                <div className="muted small">{human(a.size)} · {formatDate(a.created)}</div>
                <div className="attachment-actions">
                  <button className="link-btn small" onClick={() => download(a)}>{tr("Download")}</button>
                  {(a.author?.accountId === user.accountId || user.role === 'admin') && <button className="link-btn small" onClick={() => remove(a)}>{tr("Delete")}</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {over && <div className="drop-overlay">{tr("Drop files to attach to")} {issueKey}</div>}
      {preview && (
        <Modal title={preview.filename} onClose={() => setPreview(null)} width={900}
          footer={<><span className="spacer" /><button className="btn" onClick={() => download(preview)}>{tr("Download")}</button></>}>
          <div className="preview-body"><AuthImage src={preview.content} alt={preview.filename} /></div>
        </Modal>
      )}
    </section>
  );
}

export async function download(a) {
  const blob = await api.attachmentBlob(`${a.content}?download`);
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: a.filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

/** <img> that sends the auth header (attachments aren't public). */
export function AuthImage({ src, alt }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u, live = true;
    api.attachmentBlob(src).then((b) => { u = URL.createObjectURL(b); if (live) setUrl(u); }).catch(() => {});
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [src]);
  return url ? <img src={url} alt={alt} /> : <span className="file-badge">…</span>;
}
