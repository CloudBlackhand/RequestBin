import type { Metadata } from 'next';
import { ShareView } from '@/components/share/share-view';

export const metadata: Metadata = { title: 'Shared bin' };

export default function SharePage() {
  return <ShareView />;
}
