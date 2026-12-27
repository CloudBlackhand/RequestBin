import { isSensitiveHeader, type SearchField } from '@requestbin/shared';
import type { CapturedRequestRecord } from '../storage/types';

/**
 * Finds `needle` (already lower-cased) in a captured request and reports the fields that hold it.
 * Credential header values are never searched, so a match can't confirm a hidden secret.
 * Only text bodies are searched; binary bodies are stored as base64 and skipped.
 */
export function matchRequest(r: CapturedRequestRecord, needle: string): SearchField[] {
  const has = (text: string) => text.toLowerCase().includes(needle);
  const found: SearchField[] = [];

  if (has(r.method)) found.push('method');
  if (has(r.path)) found.push('path');
  if (Object.entries(r.query).some(([k, vs]) => has(k) || vs.some(has))) found.push('query');
  if (
    Object.entries(r.headers).some(
      ([name, values]) => has(name) || (!isSensitiveHeader(name) && values.some(has)),
    )
  ) {
    found.push('headers');
  }
  if (r.bodyEncoding === 'utf8' && has(r.bodyRaw)) found.push('body');
  return found;
}
