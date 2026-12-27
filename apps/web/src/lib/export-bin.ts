import type { CapturedRequestDetail } from '@requestbin/shared';
import { api } from './api';

const PAGE = 100;
const PARALLEL = 5;

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled.');
  }
}

/** Reads every request of a bin, oldest first. Fails as a whole rather than returning part of it. */
export async function collectBin(
  binId: string,
  token: string,
  opts: {
    redact: boolean;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<CapturedRequestDetail[]> {
  const { redact, signal, onProgress } = opts;
  const check = () => {
    if (signal?.aborted) throw new ExportCancelled();
  };

  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    check();
    const page = await api.listRequests(binId, token, { limit: PAGE, cursor });
    ids.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  ids.reverse();

  const details: CapturedRequestDetail[] = new Array(ids.length);
  let next = 0;
  let done = 0;
  onProgress?.(0, ids.length);
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, ids.length) }, async () => {
      while (next < ids.length) {
        check();
        const i = next++;
        details[i] = await api.getRequest(binId, ids[i]!, token, redact);
        onProgress?.(++done, ids.length);
      }
    }),
  );
  check();
  return details;
}
