import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuditEntry, Store } from './store/index.js';

/* Small helpers every route module shares. */

/**
 * Who did it, for the audit log.
 *
 * This reads the authenticated session, never a client-supplied header. An earlier build
 * trusted `x-meltek-user`, which meant the audit trail recorded whatever the caller
 * claimed. Every route below requires a session, so `req.user` is always present.
 */
export const actorOf = (req: Request): string => req.user?.email ?? 'unknown';

export const store_ = (req: Request): Store => (req.app.locals.store as Store);

/** Express 5 types a route param as string | string[]; we only ever declare single params. */
export const param = (req: Request, key: string): string => String((req.params as Record<string, unknown>)[key] ?? '');

export const audit = (
  store: Store, entity: string, entityId: string, action: string,
  actor: string, before: unknown, after: unknown,
): Promise<void> => {
  const entry: AuditEntry = {
    id: randomUUID(), entity, entityId, action, actor, before, after, at: new Date().toISOString(),
  };
  return store.audit(entry);
};

/** Sends a rejected promise to the error handler instead of leaving the request hanging. */
export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
