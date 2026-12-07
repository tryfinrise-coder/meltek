import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import {
  STOCK_BUCKETS, isStockKind, reconMoves, round, stockReconSchema, stockRows,
  type StockBucket, type StockKind, type StockMove, masterInScope,
} from '@meltek/schema';
import { requirePermission } from '../auth/middleware.js';
import { actorOf, audit, companiesOf, store_, wrap } from '../http.js';

/** Inventory: the stock register and stock counts, both read from the one movement ledger. */
export function buildStockRouter(): Router {
  const r = Router();

  /** Every item that has stock movements, with its balance per bucket. The client joins item details from the masters. */
  r.get('/stock', requirePermission('stock.view'), wrap(async (req, res) => {
    const store = store_(req);
    const kinds = new Map<string, StockKind>();
    const { scope } = companiesOf(req);
    for (const kind of ['rm', 'sfg', 'fg'] as const) for (const item of await store.listMaster(kind)) if (masterInScope(item, scope)) kinds.set(item.id, kind);
    res.json({ rows: stockRows(await store.stockBalances(), (id) => kinds.get(id) ?? null) });
  }));

  /** The ledger, newest first: one item's movements, or the recent ones across all items. */
  r.get('/stock/moves', requirePermission('stock.view'), wrap(async (req, res) => {
    const text = (key: string) => (typeof req.query[key] === 'string' && req.query[key] ? String(req.query[key]) : undefined);
    const limit = Math.min(5000, Math.max(1, Number(text('limit') ?? 500) || 500));
    const to = text('to');
    const store = store_(req);
    const { scope } = companiesOf(req);
    const visible = scope && new Set((await Promise.all((['rm', 'sfg', 'fg'] as const).map(kind => store.listMaster(kind)))).flat()
      .filter(item => masterInScope(item, scope)).map(item => item.id));
    // shortcut: the limit is applied before the company filter, so a company can get fewer rows than asked; filter in SQL if that matters.
    res.json((await store.listStockMoves({
      itemId: text('itemId'), refPrefix: text('refPrefix'), from: text('from'),
      // A bare date means the whole of that day.
      to: to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? `${to}T23:59:59.999Z` : to, limit,
    })).filter(move => !visible || visible.has(move.itemId)));
  }));

  /** A count: books the difference between the counted and the system quantity in each bucket. */
  r.post('/stock/recon', requirePermission('stock.adjust'), wrap(async (req, res) => {
    const store = store_(req);
    const body = stockReconSchema.parse(req.body);
    const item = await store.getMaster(body.itemId);
    if (!item || !isStockKind(item.kind) || !masterInScope(item, companiesOf(req).allowed)) return res.status(404).json({ error: 'That item no longer exists.' });

    const history = await store.listStockMoves({ itemId: item.id });
    const current = Object.fromEntries(STOCK_BUCKETS.map((bucket) => [bucket, 0])) as Record<StockBucket, number>;
    for (const move of history) current[move.bucket] = round(current[move.bucket] + move.qty);
    const changes = reconMoves(current, body.counted);
    if (!changes.length) return res.status(400).json({ error: 'Nothing changed: the counted quantities match the system.' });

    // shortcut: two counts saved in the same instant could take the same number; move to a sequence table if that ever matters.
    const ref = `SR-${String((await store.countStockRefs('SR-')) + 1).padStart(4, '0')}`;
    const now = new Date().toISOString();
    const at = body.at ? `${body.at}T${now.slice(11)}` : now;
    const moves: StockMove[] = changes.map((change) => ({
      id: randomUUID(), itemId: item.id, itemKind: item.kind as StockKind, bucket: change.bucket, qty: change.qty,
      type: history.length ? 'recon' : 'opening', ref, note: body.note || null, at, actor: actorOf(req),
    }));
    await store.addStockMoves(moves);
    await audit(store, 'stock', item.id, 'stock count', actorOf(req), current, body.counted);
    return res.status(201).json({ ref, moves });
  }));

  return r;
}
