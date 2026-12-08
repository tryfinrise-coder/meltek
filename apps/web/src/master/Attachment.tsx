import { ConfirmDialog } from '../shared/ConfirmDialog';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { FaRegFileExcel, FaRegFileImage, FaRegFilePdf } from 'react-icons/fa';
import { HiChevronLeft, HiChevronRight, HiOutlineDownload, HiOutlineExternalLink, HiOutlinePaperClip, HiX } from 'react-icons/hi';
import { MASTER_FILE_MAX_BYTES, MASTER_FILE_MAX_COUNT, MASTER_FILE_TYPES, type MasterFile } from '@meltek/schema';
import { api } from '../shared/api';

const isMasterFile = (value: unknown): value is MasterFile =>
  Boolean(value) && typeof value === 'object' && typeof (value as MasterFile).id === 'string' && typeof (value as MasterFile).name === 'string';

/** A record's files as a list. Records saved before several files were allowed hold a single one. */
export const filesOf = (value: unknown): MasterFile[] => (Array.isArray(value) ? value : [value]).filter(isMasterFile);

/** Which files the preview window shows, and which one first. */
export interface Gallery { files: MasterFile[]; at: number }

const fileUrl = (file: MasterFile, download = false) => `/api/master-file/${file.id}${download ? '?download=1' : ''}`;
const sizeOf = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const kindOf = (file: MasterFile): 'image' | 'pdf' | 'sheet' =>
  file.type.startsWith('image/') ? 'image' : file.type === 'application/pdf' ? 'pdf' : 'sheet';
const KIND_LABEL = { image: 'Image', pdf: 'PDF', sheet: 'Excel' } as const;

function FileIcon({ file }: { file: MasterFile }) {
  const kind = kindOf(file);
  return kind === 'image' ? <FaRegFileImage aria-hidden="true" /> : kind === 'pdf' ? <FaRegFilePdf aria-hidden="true" /> : <FaRegFileExcel aria-hidden="true" />;
}

/** Lists and the detail panel: one icon per file, the rest folded into "+N". Each opens the preview at that file. */
export function FileIcons({ files, onOpen, max = 3 }: { files: MasterFile[]; onOpen: (gallery: Gallery) => void; max?: number }) {
  const more = files.length - max;
  return (
    <span className="m-files">
      {files.slice(0, max).map((file, at) => (
        <button key={file.id} type="button" className="m-file-icon" data-kind={kindOf(file)} title={`${file.name} — click to view`}
          aria-label={`View ${KIND_LABEL[kindOf(file)]} ${file.name}`} onClick={() => onOpen({ files, at })}>
          <FileIcon file={file} />
        </button>
      ))}
      {more > 0 && (
        <button type="button" className="m-file-more" title={`${more} more — click to view`} aria-label={`View ${more} more files`} onClick={() => onOpen({ files, at: max })}>+{more}</button>
      )}
    </span>
  );
}

/** Details panel: one row per file with its kind and size; each opens the preview at that file. */
export function FileList({ files, onOpen }: { files: MasterFile[]; onOpen: (gallery: Gallery) => void }) {
  return (
    <ul className="m-file-list">
      {files.map((file, at) => (
        <li key={file.id}>
          <button type="button" data-kind={kindOf(file)} onClick={() => onOpen({ files, at })} title={`${file.name} — click to view`}>
            <span className="m-file-list-icon"><FileIcon file={file} /></span>
            <span className="m-file-list-name">{file.name}</span>
            <small>{KIND_LABEL[kindOf(file)]} · {sizeOf(file.size)}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Form control: uploads as soon as files are chosen, then holds the stored files' details. */
export function FileField({ id, value, onChange }: { id?: string; value: unknown; onChange: (value: MasterFile[] | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = filesOf(value);
  const room = MASTER_FILE_MAX_COUNT - current.length;

  const take = async (chosen: File[]) => {
    if (!chosen.length) return;
    setError(null);
    const tooBig = chosen.find(file => file.size > MASTER_FILE_MAX_BYTES);
    if (tooBig) { setError(`${tooBig.name} is ${sizeOf(tooBig.size)}. The limit is ${sizeOf(MASTER_FILE_MAX_BYTES)} a file.`); return; }
    if (chosen.length > room) { setError(`A record holds up to ${MASTER_FILE_MAX_COUNT} files; there is room for ${room} more.`); return; }
    setBusy(true);
    const added: MasterFile[] = [];
    try { for (const file of chosen) added.push(await api.uploadMasterFile(file)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The upload failed.'); }
    finally { setBusy(false); if (added.length) onChange([...current, ...added]); }
  };
  const [removing, setRemoving] = useState<MasterFile | null>(null);
  const remove = (file: MasterFile) => { const left = current.filter(item => item.id !== file.id); onChange(left.length ? left : undefined); };

  return (
    <div className="m-file-field">
      <ConfirmDialog open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this file?" confirmLabel="Remove file"
        onConfirm={() => { if (removing) remove(removing); setRemoving(null); }}>
        <p><strong>{removing?.name}</strong> will be taken off this record when you save it.</p>
      </ConfirmDialog>
      <input ref={input} id={id} type="file" hidden multiple accept={Object.keys(MASTER_FILE_TYPES).map(ext => `.${ext}`).join(',')}
        onChange={event => { const chosen = [...(event.target.files ?? [])]; event.target.value = ''; void take(chosen); }} />
      {current.map(file => (
        <span key={file.id} className="m-file-current" data-kind={kindOf(file)}>
          <FileIcon file={file} />
          <span title={file.name}>{file.name}</span>
          <small>{sizeOf(file.size)}</small>
          <button type="button" className="m-icon-btn danger" aria-label={`Remove ${file.name}`} title="Remove" onClick={() => setRemoving(file)}><HiX aria-hidden="true" /></button>
        </span>
      ))}
      {room > 0 && (
        <button type="button" className="m-btn" disabled={busy} onClick={() => input.current?.click()}>
          <HiOutlinePaperClip aria-hidden="true" />{busy ? 'Uploading…' : current.length ? 'Add more files' : 'Attach files'}
        </button>
      )}
      <small className="m-muted">Images, PDF or Excel, up to {sizeOf(MASTER_FILE_MAX_BYTES)} each.</small>
      {error && <small className="m-file-error" role="alert">{error}</small>}
    </div>
  );
}

/** Large preview with a slider: images and PDFs are shown in place, Excel offers a download. */
export function AttachmentPreview({ gallery, onClose }: { gallery: Gallery | null; onClose: () => void }) {
  const reduce = useReducedMotion();
  const [at, setAt] = useState(0);
  const [dir, setDir] = useState(1);
  const count = gallery?.files.length ?? 0;
  useEffect(() => { if (gallery) { setAt(Math.min(gallery.at, gallery.files.length - 1)); setDir(1); } }, [gallery]);
  const go = (next: number) => { if (!count) return; setDir(next > at ? 1 : -1); setAt((next + count) % count); };

  useEffect(() => {
    if (!gallery) return;
    // Capture phase, and stop there: Escape closes only this window, not the panel underneath.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); onClose(); }
      else if (event.key === 'ArrowRight' && count > 1) { event.stopImmediatePropagation(); go(at + 1); }
      else if (event.key === 'ArrowLeft' && count > 1) { event.stopImmediatePropagation(); go(at - 1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const file = gallery?.files[Math.min(at, count - 1)];
  return (
    <AnimatePresence>
      {gallery && file && (
        <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose}>
          <motion.div className="m-preview" role="dialog" aria-modal="true" aria-label={`Attachment ${file.name}`} onClick={event => event.stopPropagation()}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 24 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 12 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
            <header>
              <div><strong title={file.name}>{file.name}</strong><span>{KIND_LABEL[kindOf(file)]} · {sizeOf(file.size)}{count > 1 ? ` · ${at + 1} of ${count}` : ''}</span></div>
              <a className="m-btn" href={fileUrl(file)} target="_blank" rel="noreferrer"><HiOutlineExternalLink aria-hidden="true" />Open in new tab</a>
              <a className="m-btn primary" href={fileUrl(file, true)}><HiOutlineDownload aria-hidden="true" />Download</a>
              <button type="button" className="m-icon-btn" aria-label="Close" autoFocus onClick={onClose}><HiX aria-hidden="true" /></button>
            </header>
            <div className="m-preview-body">
              <AnimatePresence mode="wait" initial={false} custom={dir}>
                <motion.div key={file.id} className="m-slide" custom={dir}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, x: dir * 70 }} animate={{ opacity: 1, x: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, x: dir * -70 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
                  {kindOf(file) === 'image' ? <img src={fileUrl(file)} alt={file.name} />
                    : kindOf(file) === 'pdf' ? <iframe src={fileUrl(file)} title={file.name} />
                      : (
                        <div className="m-preview-none" data-kind="sheet">
                          <FaRegFileExcel aria-hidden="true" />
                          <strong>Excel files open on your computer</strong>
                          <span>Use Download to open this one.</span>
                        </div>
                      )}
                </motion.div>
              </AnimatePresence>
              {count > 1 && <>
                <button type="button" className="m-slide-nav prev" aria-label="Previous file" onClick={() => go(at - 1)}><HiChevronLeft aria-hidden="true" /></button>
                <button type="button" className="m-slide-nav next" aria-label="Next file" onClick={() => go(at + 1)}><HiChevronRight aria-hidden="true" /></button>
              </>}
            </div>
            {count > 1 && (
              <nav className="m-thumbs" aria-label="Files">
                {gallery.files.map((item, index) => (
                  <button key={item.id} type="button" className="m-thumb" data-kind={kindOf(item)} aria-current={index === at} title={item.name} onClick={() => go(index)}>
                    {kindOf(item) === 'image' ? <img src={fileUrl(item)} alt="" loading="lazy" /> : <FileIcon file={item} />}
                  </button>
                ))}
              </nav>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
