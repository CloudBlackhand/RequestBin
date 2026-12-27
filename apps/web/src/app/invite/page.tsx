import type { Metadata } from 'next';
import { InviteAccept } from '@/components/auth/invite-accept';

export const metadata: Metadata = { title: 'Invitation' };

export default function InvitePage() {
  return <InviteAccept />;
}
