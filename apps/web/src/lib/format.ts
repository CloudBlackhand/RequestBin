import type { RequestSummary } from '@requestbin/shared';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });

export function formatRelative(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** "23h 41m", "12m", "45s"; null once the moment has passed. */
export function formatRemaining(iso: string, now = Date.now()): string | null {
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return null;
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return `${Math.ceil(ms / 1000)}s`;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function dayLabel(iso: string, now = new Date()): string {
  const diffDays = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return new Date(iso).toLocaleDateString([], { dateStyle: 'medium' });
}

export function groupByDay<T extends { receivedAt: string }>(
  items: T[],
  now = new Date(),
): { label: string; items: T[] }[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.receivedAt, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

export function matchesSearch(item: RequestSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.method, item.path, item.contentType ?? '', item.id].some((v) =>
    v.toLowerCase().includes(q),
  );
}

/**
 * Applies an authoritative page of the newest requests to what is already on screen.
 * Anything inside the page's range that the server no longer lists is gone and is dropped
 * (this is what clears ghosts after a missed `cleared` or a retention purge). Items newer than
 * the page, ids seen live while it was loading, and, when the page is not the whole bin, items
 * older than it are kept because the page cannot speak for them.
 */
export function reconcileSummaries(
  existing: RequestSummary[],
  fetched: RequestSummary[],
  hasMore: boolean,
  live: ReadonlySet<string> = new Set(),
) {
  const newest = fetched[0]?.id;
  const oldest = fetched[fetched.length - 1]?.id;
  const kept = existing.filter(
    (item) =>
      live.has(item.id) ||
      (newest !== undefined && item.id > newest) ||
      (hasMore && oldest !== undefined && item.id < oldest),
  );
  return mergeSummaries(kept, fetched);
}

export function mergeSummaries(existing: RequestSummary[], incoming: RequestSummary[]) {
  const byId = new Map<string, RequestSummary>();
  for (const item of [...incoming, ...existing]) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
}
