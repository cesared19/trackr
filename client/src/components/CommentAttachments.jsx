// Files on a comment: picked, pasted or dropped while writing it, then shown under it.
import { useState } from 'react';
import { FileText, X } from 'lucide-react';
import { AuthImage, download, ext, human } from './Attachments.jsx';
import { Modal } from './ui.jsx';
import { tr } from '../i18n.js';

/** Files from a paste or drop event (screenshots pasted from the clipboard get a readable name). */
export function filesFromEvent(e) {
  const list = [...(e.clipboardData?.files ?? e.dataTransfer?.files ?? [])];
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  return list.map((f, i) => (f.name && f.name !== 'image.png' ? f
    : new File([f], `screenshot-${stamp}${list.length > 1 ? `-${i + 1}` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })));
}

/** Files waiting to be uploaded with a new comment or issue. */
export function PendingFiles({ files, onRemove }) {
  if (!files.length) return null;
  return (
    <ul className="pending-files">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`}>
          <span className="file-badge small-badge">{ext(f.name)}</span>
          <span className="ellipsis" title={f.name}>{f.name}</span>
          <span className="muted small">{human(f.size)}</span>
          <button type="button" className="icon-btn" aria-label={tr("Remove {0}", [f.name])} onClick={() => onRemove(i)}><X size={14} /></button>
        </li>
      ))}
    </ul>
  );
}

/** A comment's files: image thumbnails that open larger, other files as chips that download. */
export default function CommentAttachments({ items }) {
  const [preview, setPreview] = useState(null);
  if (!items?.length) return null;
  return (
    <div className="comment-files">
      {items.map((a) => (a.thumbnail ? (
        <button key={a.id} type="button" className="comment-thumb" title={a.filename} onClick={() => setPreview(a)}><AuthImage src={a.thumbnail} alt={a.filename} /></button>
      ) : (
        <button key={a.id} type="button" className="comment-file" title={tr("Download {0}", [a.filename])} onClick={() => download(a)}>
          <FileText size={15} /> <span className="ellipsis">{a.filename}</span> <span className="muted small">{human(a.size)}</span>
        </button>
      )))}
      {preview && (
        <Modal title={preview.filename} onClose={() => setPreview(null)} width={900}
          footer={<><span className="spacer" /><button className="btn" onClick={() => download(preview)}>{tr("Download")}</button></>}>
          <div className="preview-body"><AuthImage src={preview.content} alt={preview.filename} /></div>
        </Modal>
      )}
    </div>
  );
}
