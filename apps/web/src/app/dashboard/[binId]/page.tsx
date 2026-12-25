import type { Metadata } from 'next';
import { Dashboard } from '@/components/dashboard/dashboard';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function DashboardPage({ params }: { params: Promise<{ binId: string }> }) {
  const { binId } = await params;
  return <Dashboard binId={binId} />;
}
