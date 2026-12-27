import { describe, expect, it } from 'vitest';
import { isWorkspaceRole, roleAtLeast, roleRank, WORKSPACE_ROLES } from '../src';

describe('workspace roles', () => {
  it('are ordered from viewer to owner', () => {
    expect([...WORKSPACE_ROLES]).toEqual(['viewer', 'member', 'admin', 'owner']);
    expect(roleRank('owner')).toBeGreaterThan(roleRank('admin'));
  });

  it('compares with "at least"', () => {
    expect(roleAtLeast('admin', 'member')).toBe(true);
    expect(roleAtLeast('member', 'member')).toBe(true);
    expect(roleAtLeast('viewer', 'member')).toBe(false);
    expect(roleAtLeast('owner', 'owner')).toBe(true);
    expect(roleAtLeast('admin', 'owner')).toBe(false);
  });

  it('recognises only real roles', () => {
    expect(isWorkspaceRole('admin')).toBe(true);
    expect(isWorkspaceRole('root')).toBe(false);
    expect(isWorkspaceRole(undefined)).toBe(false);
  });
});
