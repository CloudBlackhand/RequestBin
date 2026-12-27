import {
  checkTarget,
  planReplay,
  REPLAY_HEADER,
  ReplayError,
  type CapturedRequestDetail,
  type ReplayPlan,
} from '@requestbin/shared';

export interface EditorState {
  url: string;
  method: string;
  headersText: string;
  bodyText: string;
  /** A binary body is not editable and is sent unchanged. */
  binaryBody: boolean;
  /** Credential headers that were left out of `headersText`. */
  skippedSensitive: string[];
}

export type BuildResult = { ok: true; plan: ReplayPlan } | { ok: false; error: string };

const PLACEHOLDER_TARGET = 'http://localhost:3000';
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// eslint-disable-next-line no-control-regex
const BAD_VALUE = /[\u0000-\u0008\u000a-\u001f\u007f]/;

function usableTarget(target: string | null, captureUrl: string): string | null {
  if (!target) return null;
  try {
    checkTarget(target, captureUrl);
    return target;
  } catch {
    return null;
  }
}

/** The editor's starting point: the captured request, minus credentials and client-managed headers. */
export function initialEditor(
  detail: CapturedRequestDetail,
  captureUrl: string,
  rememberedTarget: string | null,
): EditorState {
  const remembered = usableTarget(rememberedTarget, captureUrl);
  const plan = planReplay(detail, captureUrl, { target: remembered ?? PLACEHOLDER_TARGET });
  const binaryBody = detail.body.encoding === 'base64' && detail.body.sizeBytes > 0;
  return {
    url: remembered ? plan.url : '',
    method: plan.method,
    headersText: plan.headers
      .filter(([name]) => name !== REPLAY_HEADER)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
    bodyText: binaryBody || !plan.body ? '' : new TextDecoder().decode(plan.body),
    binaryBody,
    skippedSensitive: plan.skippedSensitive,
  };
}

export function parseHeaderLines(
  text: string,
): { headers: [string, string][] } | { error: string } {
  const headers: [string, string][] = [];
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const colon = line.indexOf(':');
    if (colon < 1) return { error: `Header line ${i + 1} needs the form "Name: value".` };
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!HEADER_NAME.test(name)) return { error: `Header line ${i + 1} has an invalid name.` };
    if (BAD_VALUE.test(value)) return { error: `Header line ${i + 1} has an invalid value.` };
    headers.push([name, value]);
  }
  return { headers };
}

/** Turns the edited fields into a request. What the user typed is what is sent. */
export function buildEditedRequest(
  state: EditorState,
  detail: CapturedRequestDetail,
  captureUrl: string,
): BuildResult {
  if (!state.url.trim()) return { ok: false, error: 'Enter the URL to send to.' };
  let target: URL;
  try {
    target = checkTarget(state.url.trim(), captureUrl);
  } catch (err) {
    if (err instanceof ReplayError) return { ok: false, error: err.message };
    throw err;
  }
  const method = state.method.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(method))
    return { ok: false, error: 'Method must be letters only, like POST.' };
  const parsed = parseHeaderLines(state.headersText);
  if ('error' in parsed) return { ok: false, error: parsed.error };

  let body: Uint8Array | undefined;
  if (state.binaryBody) {
    body = planReplay(detail, captureUrl, { target: PLACEHOLDER_TARGET }).body;
  } else if (state.bodyText) body = new TextEncoder().encode(state.bodyText);
  if (method === 'GET' || method === 'HEAD') body = undefined;

  return {
    ok: true,
    plan: {
      method,
      url: target.toString(),
      headers: [...parsed.headers, [REPLAY_HEADER, detail.id]],
      body,
      skippedSensitive: state.skippedSensitive,
    },
  };
}

/** The part of a sent-to URL worth reusing: without the captured sub-path and query that get re-added. */
export function targetToRemember(url: string, detail: CapturedRequestDetail): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return '';
  }
  const prefix = `/b/${detail.binId}`;
  const suffix = detail.path.startsWith(prefix) ? detail.path.slice(prefix.length) : '';
  if (suffix && parsed.pathname.endsWith(suffix)) {
    parsed.pathname = parsed.pathname.slice(0, -suffix.length) || '/';
  }
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}
