import type { AuditAction } from '@requestbin/shared';
import { generateAuditEntryId } from '../../lib/security';
import type { AuditEntryRecord, TeamStore } from '../storage/team-types';

export interface ActorRef {
  type: 'user' | 'key';
  id: string;
  label: string;
}

interface WriteInput {
  workspaceId: string;
  actor: ActorRef;
  action: AuditAction;
  targetType?: AuditEntryRecord['targetType'];
  targetId?: string | null;
  targetLabel?: string | null;
  details?: Record<string, unknown> | null;
}

/** One entry, built the same way everywhere. Never writes a secret or a request body. */
export async function writeAudit(team: TeamStore, now: Date, input: WriteInput): Promise<void> {
  await team.createAuditEntries([
    {
      id: generateAuditEntryId(),
      workspaceId: input.workspaceId,
      actorType: input.actor.type,
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      targetLabel: input.targetLabel ?? null,
      details: input.details ?? null,
      createdAt: now,
    },
  ]);
}
