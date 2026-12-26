import type { BinResponse } from '@requestbin/shared';
import { boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const bins = pgTable(
  'bins',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    managementTokenHash: text('management_token_hash').notNull(),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    deletedAt: timestamptz('deleted_at'),
    response: jsonb('response_json').$type<BinResponse>(),
  },
  (t) => [index('bins_expires_at_idx').on(t.expiresAt)],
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
