/** What someone may do in a workspace, from least to most. See ADR 0007. */
export const WORKSPACE_ROLES = ['viewer', 'member', 'admin', 'owner'] as const;

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const roleRank = (role: WorkspaceRole): number => WORKSPACE_ROLES.indexOf(role);

/** True when `role` is `minimum` or higher. */
export const roleAtLeast = (role: WorkspaceRole, minimum: WorkspaceRole): boolean =>
  roleRank(role) >= roleRank(minimum);

export const isWorkspaceRole = (value: unknown): value is WorkspaceRole =>
  typeof value === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(value);
