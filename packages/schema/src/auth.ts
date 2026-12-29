import { z } from 'zod';
import { MASTERS, MASTER_KINDS, type MasterKind } from './master.js';

/**
 * Roles and permissions.
 *
 * One matrix, shared by the API and the web app: the server enforces it, the interface
 * reads the same table to decide what to show. A control that is hidden is also refused,
 * and a control that is refused is not shown — they cannot drift apart.
 */

export const ROLES = ['viewer', 'engineer', 'approver', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const roleSchema = z.enum(ROLES);

export const ROLE_LABEL: Record<Role, string> = {
  viewer: 'Viewer',
  engineer: 'Engineer',
  approver: 'Approver',
  admin: 'Administrator',
};

export const ROLE_DESCRIPTION: Record<Role, string> = {
  viewer: 'Read designs, calculations and reference data. Can download sheets, changes nothing.',
  engineer: 'Raise, edit and calculate designs, and record manufactured results.',
  approver: 'Everything an engineer does, plus approving designs and maintaining reference data.',
  admin: 'Full access, including user accounts.',
};

const BASE_PERMISSIONS = [
  'designs.view',
  'designs.create',
  'designs.edit',
  'designs.calculate',
  'designs.select',
  'designs.revise',
  'designs.archive',
  'designs.delete',
  'designs.approve',
  'results.record',
  'reference.view',
  'reference.edit',
  'customers.edit',
  'customers.delete',
  'stock.view',
  'stock.adjust',
  'inward.view',
  'inward.create',
  'inward.edit',
  'iqc.inspect',
  'returns.view',
  'returns.create',
  'indent.view',
  'indent.create',
  'indent.issue',
  'production.view',
  'production.create',
  'production.issue',
  'production.check',
  'purchase.view',
  'purchase.create',
  'purchase.edit',
  'purchase.approve',
  'cpo.view',
  'cpo.create',
  'cpo.edit',
  'cpo.delete',
  'cpo.dispatch',
  'users.manage',
] as const;

export const MASTER_ACTIONS = ['view', 'create', 'edit', 'delete'] as const;
export type MasterAction = (typeof MASTER_ACTIONS)[number];
export type MasterPermission = `master.${MasterKind}.${MasterAction}`;
export const masterPermission = (kind: MasterKind, action: MasterAction): MasterPermission => `master.${kind}.${action}`;

export type Permission = (typeof BASE_PERMISSIONS)[number] | MasterPermission;

/** Every permission there is: the fixed ones, then view/create/edit/delete for each master. */
export const PERMISSIONS: readonly Permission[] = [
  ...BASE_PERMISSIONS,
  ...MASTER_KINDS.flatMap(kind => MASTER_ACTIONS.map(action => masterPermission(kind, action))),
];

const allMasters = (...actions: MasterAction[]): Permission[] =>
  MASTER_KINDS.flatMap(kind => actions.map(action => masterPermission(kind, action)));

const VIEWER: Permission[] = ['designs.view', 'reference.view', 'stock.view', 'inward.view', 'returns.view', 'indent.view', 'production.view', 'purchase.view', 'cpo.view', ...allMasters('view')];

const ENGINEER: Permission[] = [
  ...VIEWER,
  'designs.create',
  'designs.edit',
  'designs.calculate',
  'designs.select',
  'designs.revise',
  'designs.archive',
  // Approved work is protected separately, by the route: no role can delete it.
  'designs.delete',
  'results.record',
  'customers.edit',
  'indent.create',
];

const APPROVER: Permission[] = [
  ...ENGINEER,
  'designs.approve',
  // Reference data changes every future calculation, so it sits above the engineer role.
  'reference.edit',
  'customers.delete',
  'stock.adjust',
  'inward.create',
  'inward.edit',
  'iqc.inspect',
  'returns.create',
  'indent.issue',
  'production.create',
  'production.issue',
  'production.check',
  'purchase.create',
  'purchase.edit',
  'purchase.approve',
  'cpo.create',
  'cpo.edit',
  'cpo.delete',
  'cpo.dispatch',
  ...allMasters('create', 'edit', 'delete'),
];

const ADMIN: Permission[] = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  viewer: VIEWER,
  engineer: ENGINEER,
  approver: APPROVER,
  admin: ADMIN,
};

/** A row of the access table: one page, with the tick boxes it offers. */
export interface PermissionPage {
  page: string;
  group: string;
  view?: Permission;
  create?: Permission;
  edit?: Permission;
  delete?: Permission;
  /** Page-specific rights beyond the four standard ones. */
  more?: { permission: Permission; label: string }[];
}

export const PERMISSION_PAGES: readonly PermissionPage[] = [
  {
    page: 'Designs', group: 'Design', view: 'designs.view', create: 'designs.create', edit: 'designs.edit', delete: 'designs.delete',
    more: [
      { permission: 'designs.calculate', label: 'Calculate' },
      { permission: 'designs.select', label: 'Choose option' },
      { permission: 'designs.revise', label: 'Revise' },
      { permission: 'designs.archive', label: 'Archive' },
      { permission: 'designs.approve', label: 'Approve' },
      { permission: 'results.record', label: 'Record results' },
    ],
  },
  { page: 'Design customers', group: 'Design', edit: 'customers.edit', delete: 'customers.delete' },
  { page: 'Reference data', group: 'Design', view: 'reference.view', edit: 'reference.edit' },
  { page: 'Stock', group: 'Inventory', view: 'stock.view', edit: 'stock.adjust' },
  { page: 'Material inward (GRN)', group: 'Inventory', view: 'inward.view', create: 'inward.create', edit: 'inward.edit', more: [{ permission: 'iqc.inspect', label: 'IQC inspect' }] },
  { page: 'Return challan', group: 'Inventory', view: 'returns.view', create: 'returns.create' },
  { page: 'Consumable indent', group: 'Inventory', view: 'indent.view', create: 'indent.create', more: [{ permission: 'indent.issue', label: 'Issue slip' }] },
  { page: 'CPO registration', group: 'Customer Order', view: 'cpo.view', create: 'cpo.create', edit: 'cpo.edit', delete: 'cpo.delete', more: [{ permission: 'cpo.dispatch', label: 'Dispatch' }] },
  { page: 'Purchase orders', group: 'Purchase', view: 'purchase.view', create: 'purchase.create', edit: 'purchase.edit', more: [{ permission: 'purchase.approve', label: 'Approve / close' }] },
  { page: 'Production plans', group: 'Production', view: 'production.view', create: 'production.create', more: [{ permission: 'production.issue', label: 'Material issue' }, { permission: 'production.check', label: 'Final QC' }] },
  ...MASTER_KINDS.map(kind => ({
    page: MASTERS[kind].title, group: 'Masters',
    view: masterPermission(kind, 'view'), create: masterPermission(kind, 'create'),
    edit: masterPermission(kind, 'edit'), delete: masterPermission(kind, 'delete'),
  })),
];

/**
 * An account as far as access goes: its built-in role, the ticks of a custom role it is given
 * (looked up by the server), and its own ticks when they differ from either.
 */
export interface AccessHolder { role: Role; permissions?: readonly Permission[] | null; rolePermissions?: readonly Permission[] | null }

/**
 * What an account may do. Administrators always hold everything, so nobody can lock the
 * works out by unticking a box. Other accounts use their own ticks if set, else their role's.
 * Managing users stays with administrators: anyone who could edit access could grant themselves anything.
 */
export function permissionsOf(user: AccessHolder | null | undefined): readonly Permission[] {
  if (!user) return [];
  if (user.role === 'admin') return ADMIN;
  const own = user.permissions ?? user.rolePermissions;
  return own ? own.filter(permission => permission !== 'users.manage') : ROLE_PERMISSIONS[user.role];
}

export function can(user: AccessHolder | null | undefined, permission: Permission): boolean {
  return permissionsOf(user).includes(permission);
}

/** Unknown names dropped and repeats removed; null means "use the role's". */
export const permissionsSchema = z.array(z.string())
  .transform(list => [...new Set(list)].filter((item): item is Permission => (PERMISSIONS as readonly string[]).includes(item) && item !== 'users.manage'))
  .nullable();

/* ─────────────────────────── payloads ─────────────────────────── */

export const emailSchema = z
  .string()
  .min(1, 'Email is required.')
  .email('Enter a valid email address.')
  .transform((v) => v.trim().toLowerCase());

/**
 * Long over complex. Length is what actually resists guessing, and a rule that forces
 * symbols mostly produces one predictable symbol on the end.
 */
export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(200, 'That is longer than 200 characters.');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.'),
});

export const setupSchema = z.object({
  name: z.string().min(1, 'Your name is required.'),
  email: emailSchema,
  password: passwordSchema,
});

/** Companies (Vertical names) an account may work for; empty = all of them. */
export const companiesSchema = z.array(z.string().trim().min(1).max(120)).max(50).transform(list => [...new Set(list)]);

export const userCreateSchema = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: emailSchema,
  role: roleSchema,
  password: passwordSchema,
  permissions: permissionsSchema.optional(),
  companies: companiesSchema.optional(),
  customRole: z.string().max(40).nullable().optional(),
});

export const userUpdateSchema = z.object({
  name: z.string().min(1, 'Name is required.').optional(),
  email: emailSchema.optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
  permissions: permissionsSchema.optional(),
  companies: companiesSchema.optional(),
  customRole: z.string().max(40).nullable().optional(),
  /** Set by an administrator; the holder should change it at next sign-in. */
  password: passwordSchema.optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: passwordSchema,
});

/** A role an administrator makes: a name and its set of ticks. Never an administrator role. */
export const customRoleSchema = z.object({
  name: z.string().trim().min(1, 'Give the role a name.').max(40, 'Keep the name under 40 characters.'),
  description: z.string().trim().max(300).optional().default(''),
  permissions: z.array(z.string()).transform(list => [...new Set(list)].filter((item): item is Permission => (PERMISSIONS as readonly string[]).includes(item) && item !== 'users.manage')),
});
export type CustomRoleDto = z.infer<typeof customRoleSchema>;
export interface CustomRole { id: string; name: string; description: string; permissions: Permission[]; createdAt: string; updatedAt: string }

export type LoginDto = z.infer<typeof loginSchema>;
export type SetupDto = z.infer<typeof setupSchema>;
export type UserCreateDto = z.infer<typeof userCreateSchema>;
export type UserUpdateDto = z.infer<typeof userUpdateSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;
