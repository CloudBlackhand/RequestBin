/** What the audit log records. The dashboard renders these; add at the end, never reuse one. */
export const AUDIT_ACTIONS = [
  'sign-in',
  'invite-created',
  'invite-revoked',
  'invite-accepted',
  'member-role-changed',
  'member-removed',
  'key-created',
  'key-revoked',
  'bin-created',
  'bin-cleared',
  'bin-deleted',
  'retention-changed',
  'share-created',
  'share-revoked',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
