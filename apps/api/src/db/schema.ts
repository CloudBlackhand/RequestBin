import type { AuditAction, BinResponse } from '@requestbin/shared';
import { sql } from 'drizzle-orm';
import type { WorkspaceRole } from '@requestbin/shared';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const bins = pgTable(
  'bins',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    managementTokenHash: text('management_token_hash'),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    deletedAt: timestamptz('deleted_at'),
    response: jsonb('response_json').$type<BinResponse>(),
  },
  (t) => [
    index('bins_expires_at_idx').on(t.expiresAt),
    index('bins_workspace_id_created_at_idx').on(t.workspaceId, t.createdAt),
  ],
);

export const capturedRequests = pgTable(
  'captured_requests',
  {
    id: text('id').primaryKey(),
    binId: text('bin_id')
      .notNull()
      .references(() => bins.id, { onDelete: 'cascade' }),
    method: text('method').notNull(),
    path: text('path').notNull(),
    queryJson: jsonb('query_json').$type<Record<string, string[]>>().notNull(),
    headersJson: jsonb('headers_json').$type<Record<string, string[]>>().notNull(),
    contentType: text('content_type'),
    bodyRaw: text('body_raw').notNull(),
    bodyEncoding: text('body_encoding').$type<'utf8' | 'base64'>().notNull(),
    bodyParsedJson: jsonb('body_parsed_json'),
    bodyIsJson: boolean('body_is_json').notNull(),
    bodySizeBytes: integer('body_size_bytes').notNull(),
    sourceIp: text('source_ip'),
    userAgent: text('user_agent'),
    receivedAt: timestamptz('received_at').notNull(),
  },
  (t) => [index('captured_requests_bin_id_id_idx').on(t.binId, t.id)],
);

export const binShares = pgTable(
  'bin_shares',
  {
    id: text('id').primaryKey(),
    binId: text('bin_id')
      .notNull()
      .references(() => bins.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [
    uniqueIndex('bin_shares_token_hash_idx').on(t.tokenHash),
    index('bin_shares_bin_id_idx').on(t.binId),
  ],
);

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamptz('created_at').notNull(),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    lastUsedAt: timestamptz('last_used_at').notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const auditEntries = pgTable(
  'audit_entries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    actorType: text('actor_type').$type<'user' | 'key'>().notNull(),
    actorId: text('actor_id').notNull(),
    actorLabel: text('actor_label').notNull(),
    action: text('action').$type<AuditAction>().notNull(),
    targetType: text('target_type').$type<'workspace' | 'user' | 'invite' | 'key' | 'bin' | null>(),
    targetId: text('target_id'),
    targetLabel: text('target_label'),
    details: jsonb('details_json').$type<Record<string, unknown>>(),
    createdAt: timestamptz('created_at').notNull(),
  },
  (t) => [index('audit_entries_workspace_id_created_at_idx').on(t.workspaceId, t.createdAt)],
);

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  retentionSeconds: integer('retention_seconds'),
  createdAt: timestamptz('created_at').notNull(),
});

export const memberships = pgTable(
  'memberships',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<WorkspaceRole>().notNull(),
    createdAt: timestamptz('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('memberships_user_id_idx').on(t.userId),
  ],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role').$type<'viewer' | 'member'>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at'),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [index('api_keys_workspace_id_idx').on(t.workspaceId)],
);

export const invites = pgTable(
  'invites',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    role: text('role').$type<WorkspaceRole>().notNull(),
    email: text('email'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    usedBy: text('used_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [index('invites_workspace_id_idx').on(t.workspaceId)],
);
