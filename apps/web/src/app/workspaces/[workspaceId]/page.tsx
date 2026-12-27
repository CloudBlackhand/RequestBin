import type { Metadata } from 'next';
import { WorkspaceShell } from '@/components/workspaces/workspace-shell';

export const metadata: Metadata = { title: 'Workspace' };

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  return <WorkspaceShell workspaceId={workspaceId} />;
}
