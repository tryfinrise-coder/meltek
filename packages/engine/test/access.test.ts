import { describe, expect, it } from 'vitest';
import { PERMISSIONS, PERMISSION_PAGES, ROLE_PERMISSIONS, can, masterPermission, permissionsOf, permissionsSchema } from '@meltek/schema';

describe('user access', () => {
  it('uses the role defaults until the account has its own ticks', () => {
    expect(permissionsOf({ role: 'viewer' })).toEqual(ROLE_PERMISSIONS.viewer);
    expect(can({ role: 'viewer' }, masterPermission('rm', 'view'))).toBe(true);
    expect(can({ role: 'viewer' }, masterPermission('rm', 'edit'))).toBe(false);
    const clerk = { role: 'viewer' as const, permissions: [masterPermission('rm', 'view'), masterPermission('rm', 'create')] };
    expect(can(clerk, masterPermission('rm', 'create'))).toBe(true);
    expect(can(clerk, masterPermission('fg', 'view'))).toBe(false);
    expect(can(clerk, 'designs.view')).toBe(false);
  });

  it('keeps administrators whole and user management with them', () => {
    expect(permissionsOf({ role: 'admin', permissions: [] })).toEqual(PERMISSIONS);
    expect(can({ role: 'approver', permissions: ['users.manage'] }, 'users.manage')).toBe(false);
    expect(permissionsSchema.parse(['users.manage', 'designs.view', 'designs.view', 'nonsense'])).toEqual(['designs.view']);
    expect(permissionsSchema.parse(null)).toBeNull();
  });

  it('lists every permission except user management on some page', () => {
    const onPages = PERMISSION_PAGES.flatMap(page => [page.view, page.create, page.edit, page.delete, ...(page.more ?? []).map(item => item.permission)]);
    expect(PERMISSIONS.filter(permission => !onPages.includes(permission))).toEqual(['users.manage']);
  });
});

describe('custom roles', () => {
  it('use the role ticks unless the person has their own', () => {
    const roleTicks = ['designs.view'] as const;
    expect(permissionsOf({ role: 'viewer', rolePermissions: roleTicks })).toEqual(['designs.view']);
    expect(permissionsOf({ role: 'viewer', rolePermissions: roleTicks, permissions: ['reference.view'] })).toEqual(['reference.view']);
    expect(permissionsOf({ role: 'viewer', rolePermissions: [...roleTicks, 'users.manage'] })).toEqual(['designs.view']);
    expect(permissionsOf({ role: 'admin', rolePermissions: roleTicks })).toContain('users.manage');
  });
});
