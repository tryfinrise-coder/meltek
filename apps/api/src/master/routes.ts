import express, { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  MASTERS, MASTER_KINDS, MASTER_FILE_MAX_BYTES, masterChanges, MASTER_FILE_TYPES, cleanMasterData, isMasterKind, masterRefValue, masterUses,
  nextMasterCode, type MasterKind, type MasterRecord, can, masterPermission, type MasterAction, type Permission, masterInScope,
} from '@meltek/schema';
import type { NextFunction } from 'express';
import { actorOf, audit, companiesOf, param, store_, wrap } from '../http.js';

const deny = (res: Response) => res.status(403).json({ error: 'Your account does not have access to do this. Ask an administrator if you need it.', code: 'FORBIDDEN' });

/** Gate on view/create/edit/delete of the master named in the URL; an unknown kind falls through to the route's 404. */
const requireMaster = (...actions: MasterAction[]) => (req: Request, res: Response, next: NextFunction): void => {
  const kind = String(req.params.kind ?? '');
  if (!req.user) { res.status(401).json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }); return; }
  if (isMasterKind(kind) && !actions.every(action => can(req.user, masterPermission(kind, action)))) { deny(res); return; }
  next();
};

/**
 * Reading a list is also allowed to anyone who may view a master whose form picks from it,
 * so an RM clerk without UOM access still gets the UOM dropdown.
 */
const requireListView = (req: Request, res: Response, next: NextFunction): void => {
  const kind = String(req.params.kind ?? '');
  if (!req.user) { res.status(401).json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }); return; }
  if (!isMasterKind(kind)) { next(); return; }
  const usedBy = MASTER_KINDS.filter(other => [...MASTERS[other].fields, ...(MASTERS[other].groups ?? []).flatMap(group => group.fields)]
    .some(field => field.ref?.includes(kind)));
  if ([kind, ...usedBy].some(other => can(req.user, masterPermission(other, 'view')))) { next(); return; }
  deny(res);
};

/** Any master, for attachments, which are not tied to one kind in the URL. */
const requireAnyMaster = (...actions: MasterAction[]) => (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) { res.status(401).json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }); return; }
  if (MASTER_KINDS.some(kind => actions.some(action => can(req.user, masterPermission(kind, action))))) { next(); return; }
  // Customer orders attach PO copies with the same file store.
  if (actions.some(action => can(req.user, `cpo.${action}` as Permission))) { next(); return; }
  deny(res);
};

/** Material masters and their attachments. Mounted inside the authenticated router. */
export function buildMasterRouter(): Router {
  const r = Router();

  /* ─────────── master attachments ─────────── */

  /*
   * shortcut: a file is kept as one row of the generic master table under the private kind 'file',
   * base64 in its JSON, so all three stores hold it with no new table. Fine for a few MB per file;
   * move to object storage if attachments grow large or numerous. A file whose form is cancelled
   * after upload is left behind unreferenced.
   */
  const FILE_KIND = 'file' as unknown as MasterKind;

  r.post('/master-file', requireAnyMaster('create', 'edit'),
    express.raw({ type: 'application/octet-stream', limit: MASTER_FILE_MAX_BYTES }),
    wrap(async (req, res) => {
      const name = String(req.query.name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 200);
      const type = MASTER_FILE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
      if (!name || !type) return res.status(400).json({ error: `That kind of file cannot be attached. Allowed: ${Object.keys(MASTER_FILE_TYPES).join(', ')}.` });
      const body: unknown = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: 'The file is empty.' });
      const now = new Date().toISOString();
      const id = randomUUID();
      await store_(req).saveMaster([{
        id, kind: FILE_KIND, code: null, status: 'active', createdAt: now, updatedAt: now, createdBy: actorOf(req),
        data: { name, type, size: body.length, base64: body.toString('base64') },
      }]);
      return res.status(201).json({ id, name, size: body.length, type });
    }));

  r.get('/master-file/:id', requireAnyMaster('view'), wrap(async (req, res) => {
    const record = await store_(req).getMaster(param(req, 'id'));
    if (!record || record.kind !== FILE_KIND || typeof record.data.base64 !== 'string') return res.status(404).json({ error: 'No such file.' });
    const type = String(record.data.type);
    // Only images and PDFs open in the browser; everything else is handed over as a download.
    const inline = req.query.download === undefined && (type.startsWith('image/') || type === 'application/pdf');
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(String(record.data.name))}`);
    return res.send(Buffer.from(record.data.base64, 'base64'));
  }));

  /* ─────────── material masters ─────────── */

  const masterKind = (req: Request, res: Response): MasterKind | null => {
    const kind = param(req, 'kind');
    if (isMasterKind(kind)) return kind;
    res.status(404).json({ error: 'No master with that name.' });
    return null;
  };
  const masterStatus = (value: unknown): 'active' | 'inactive' =>
    String(value ?? '').toLowerCase() === 'inactive' ? 'inactive' : 'active';
  const nameOf = (kind: MasterKind, data: Record<string, unknown>): string =>
    // A location is its store, rack and bin together; two bins in one store are different records.
    (kind === 'location' ? masterRefValue({ kind, code: null, data }) : String(data[MASTERS[kind].nameKey] ?? '')).trim().toLowerCase();

  /**
   * Company ticks: a new record is ticked for the company being worked for. An account limited to some
   * companies only changes those ticks; ticks for companies it does not work for stay as they were.
   */
  const withCompanies = (req: Request, kind: MasterKind, data: Record<string, unknown>, before: Record<string, unknown> | null) => {
    if (!MASTERS[kind].fields.some(field => field.key === 'companies')) return data;
    const { allowed, selected } = companiesOf(req);
    const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
    let next = list(data.companies);
    if (allowed) next = [...new Set([...next.filter(c => allowed.includes(c)), ...list(before?.companies).filter(c => !allowed.includes(c))])];
    if (!before && !next.length && selected) next = [selected];
    if (allowed && !next.some(c => allowed.includes(c))) next.push(selected ?? allowed[0]!);
    return { ...data, companies: next };
  };
  const mine = (req: Request, record: MasterRecord) => masterInScope(record, companiesOf(req).allowed);

  r.get('/master/:kind', requireListView, wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const { allowed, scope } = companiesOf(req);
    // The company list itself only narrows to the account's companies, so the top-bar picker keeps every choice.
    res.json((await store_(req).listMaster(kind)).filter(record => masterInScope(record, kind === 'vertical' ? allowed : scope)));
  }));

  r.post('/master/:kind', requireMaster('create'), wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const store = store_(req);
    const cleaned = cleanMasterData(kind, req.body?.data);
    if (cleaned.errors.length) return res.status(400).json({ error: cleaned.errors.join(' ') });
    const data = withCompanies(req, kind, cleaned.data, null);
    const existing = await store.listMaster(kind);
    if (existing.some((record) => nameOf(kind, record.data) === nameOf(kind, data))) {
      return res.status(409).json({ error: `Another ${MASTERS[kind].singular} already has that name.` });
    }
    const now = new Date().toISOString();
    const record: MasterRecord = {
      id: randomUUID(), kind, code: nextMasterCode(kind, existing.map((e) => e.code ?? '')),
      status: masterStatus(req.body?.status), data, createdAt: now, updatedAt: now, createdBy: actorOf(req),
    };
    await store.saveMaster([record]);
    await audit(store, `master.${kind}`, record.id, 'create', actorOf(req), null, record);
    return res.status(201).json(record);
  }));

  r.patch('/master/:kind/:id', requireMaster('edit'), wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const store = store_(req);
    const existing = await store.getMaster(param(req, 'id'));
    if (!existing || existing.kind !== kind || !mine(req, existing)) return res.status(404).json({ error: `No ${MASTERS[kind].singular} with that id.` });
    // A status-only change (the Active/Inactive switch in the list) sends no data.
    let data = existing.data;
    if (req.body?.data !== undefined) {
      const cleaned = cleanMasterData(kind, req.body.data);
      if (cleaned.errors.length) return res.status(400).json({ error: cleaned.errors.join(' ') });
      data = withCompanies(req, kind, cleaned.data, existing.data);
      const others = (await store.listMaster(kind)).filter((record) => record.id !== existing.id);
      if (others.some((record) => nameOf(kind, record.data) === nameOf(kind, data))) {
        return res.status(409).json({ error: `Another ${MASTERS[kind].singular} already has that name.` });
      }
    }
    const updated: MasterRecord = {
      ...existing, data,
      status: req.body?.status === undefined ? existing.status : masterStatus(req.body.status),
      updatedAt: new Date().toISOString(),
    };
    await store.saveMaster([updated]);
    await audit(store, `master.${kind}`, updated.id, 'update', actorOf(req), existing, updated);
    return res.json(updated);
  }));

  r.delete('/master/:kind/:id', requireMaster('delete'), wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const store = store_(req);
    const existing = await store.getMaster(param(req, 'id'));
    if (!existing || existing.kind !== kind || !mine(req, existing)) return res.status(404).json({ error: `No ${MASTERS[kind].singular} with that id.` });
    const everything = (await Promise.all(MASTER_KINDS.map((k) => store.listMaster(k)))).flat();
    const uses = masterUses(existing, everything);
    if (uses.length) {
      const names = uses.slice(0, 5).map((u) => u.code ?? String(u.data[MASTERS[u.kind].nameKey] ?? '')).join(', ');
      return res.status(409).json({
        error: `This ${MASTERS[kind].singular} is used by ${uses.length} other record${uses.length === 1 ? '' : 's'} (${names}${uses.length > 5 ? ', …' : ''}). `
          + `Change ${uses.length === 1 ? 'that record' : 'those records'} first${MASTERS[kind].hasStatus ? ', or set this one to Inactive instead' : ''}.`,
      });
    }
    await store.deleteMaster(existing.id);
    await audit(store, `master.${kind}`, existing.id, 'delete', actorOf(req), existing, null);
    return res.status(204).end();
  }));

  /**
   * Bulk import, used for Excel uploads and for bringing records over from the previous system.
   * A row with a code that already exists updates that record; otherwise a row whose name
   * already exists updates that one; everything else is added. Nothing is saved if any row is invalid.
   */
  r.post('/master/:kind/import', requireMaster('create', 'edit'), wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const store = store_(req);
    const rows: unknown[] = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 2000) : [];
    if (!rows.length) return res.status(400).json({ error: 'The file has no rows to import.' });
    const existing = await store.listMaster(kind);
    const byCode = new Map(existing.filter((e) => e.code).map((e) => [e.code!.toUpperCase(), e]));
    const byName = new Map(existing.map((e) => [nameOf(kind, e.data), e]));
    const codes = existing.map((e) => e.code ?? '');
    const now = new Date().toISOString();
    const problems: string[] = [];
    const toSave: MasterRecord[] = [];
    const changed: { before: MasterRecord; after: MasterRecord }[] = [];
    let added = 0;
    rows.forEach((raw, index) => {
      const row = (raw && typeof raw === 'object' ? raw : {}) as { code?: unknown; status?: unknown; data?: unknown };
      const cleaned = cleanMasterData(kind, row.data);
      if (cleaned.errors.length) { problems.push(`Row ${index + 1}: ${cleaned.errors.join(' ')}`); return; }
      const code = typeof row.code === 'string' && row.code.trim() ? row.code.trim().slice(0, 40) : null;
      const match = (code ? byCode.get(code.toUpperCase()) : undefined) ?? byName.get(nameOf(kind, cleaned.data));
      if (match && !mine(req, match)) { problems.push(`Row ${index + 1}: ${match.code ?? nameOf(kind, cleaned.data)} belongs to a company you do not work for.`); return; }
      const data = withCompanies(req, kind, cleaned.data, match?.data ?? null);
      if (match) {
        const next = { ...match, data, status: row.status === undefined ? match.status : masterStatus(row.status), updatedAt: now };
        if (masterChanges(MASTERS[kind], match, next).length) changed.push({ before: match, after: next });
        toSave.push(next);
        return;
      }
      const assigned = MASTERS[kind].code ? code ?? nextMasterCode(kind, codes) : null;
      if (assigned) codes.push(assigned);
      const record: MasterRecord = {
        id: randomUUID(), kind, code: assigned, status: masterStatus(row.status), data,
        createdAt: now, updatedAt: now, createdBy: actorOf(req),
      };
      if (assigned) byCode.set(assigned.toUpperCase(), record);
      byName.set(nameOf(kind, data), record);
      toSave.push(record);
      added += 1;
    });
    if (problems.length) {
      return res.status(400).json({ error: `Nothing was imported. ${problems.slice(0, 5).join(' ')}${problems.length > 5 ? ` …and ${problems.length - 5} more rows.` : ''}` });
    }
    await store.saveMaster(toSave);
    await audit(store, `master.${kind}`, kind, 'import', actorOf(req), null, { added, updated: toSave.length - added });
    // Each record an import really changed gets its own history line. New records need none: they carry who created them and when.
    // shortcut: one audit write per changed row; batch these if imports that change thousands of rows become routine.
    for (const { before, after } of changed) await audit(store, `master.${kind}`, after.id, 'import', actorOf(req), before, after);
    return res.json({ added, updated: toSave.length - added });
  }));

  /** Who changed what and when, newest first. Older entries hold whole records; only the differences are sent. */
  r.get('/master/:kind/:id/history', requireMaster('view'), wrap(async (req, res) => {
    const kind = masterKind(req, res);
    if (!kind) return;
    const store = store_(req);
    const record = await store.getMaster(param(req, 'id'));
    if (!record || record.kind !== kind || !mine(req, record)) return res.status(404).json({ error: 'No such record.' });
    const users = await store.listUsers();
    const nameOf = new Map(users.map(user => [user.email.toLowerCase(), user.name]));
    const entries = (await store.listAudit(record.id)).filter(entry => entry.entity === `master.${kind}`).reverse().map(entry => {
      const before = entry.before as MasterRecord | null; const after = entry.after as MasterRecord | null;
      return {
        id: entry.id, action: entry.action, at: entry.at, actor: entry.actor, actorName: nameOf.get(entry.actor.toLowerCase()) ?? null,
        changes: before?.data && after?.data ? masterChanges(MASTERS[kind], before, after) : [],
      };
    });
    const creator = record.createdBy ?? '';
    return res.json({ entries, createdAt: record.createdAt, createdBy: creator, createdByName: nameOf.get(creator.toLowerCase()) ?? null });
  }));

  return r;
}
