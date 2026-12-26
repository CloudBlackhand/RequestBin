import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import { paint, type Io } from './context';
import type { ReplayOutcome, ReplayPlan, ReplayResponse } from './replay';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The part of the path after `/b/<binId>`, which is what the sender actually chose. */
export const subPath = (path: string, binId: string): string => {
  const prefix = `/b/${binId}`;
  return (path.startsWith(prefix) ? path.slice(prefix.length) : path) || '/';
};

const clock = (iso: string) => new Date(iso).toISOString().slice(11, 19);

export function requestLine(io: Io, binId: string, r: RequestSummary): string {
  const method = paint(io, 'cyan', r.method.padEnd(7));
  const meta = paint(
    io,
    'dim',
    `${formatBytes(r.sizeBytes)}${r.contentType ? `  ${r.contentType}` : ''}`,
  );
  return `${paint(io, 'dim', clock(r.receivedAt))}  ${method} ${subPath(r.path, binId)}  ${meta}`;
}

export function statusColor(status: number): 'green' | 'yellow' | 'red' {
  return status < 300 ? 'green' : status < 400 ? 'yellow' : 'red';
}

export function outcomeLine(io: Io, outcome: ReplayOutcome): string {
  if (!outcome.ok)
    return `${paint(io, 'red', '✗')} ${outcome.error} ${paint(io, 'dim', `${outcome.durationMs} ms`)}`;
  const { status, statusText, durationMs, sizeBytes, bodyTruncated } = outcome.response;
  const code = paint(io, statusColor(status), `${status} ${statusText}`.trim());
  const size = `${formatBytes(sizeBytes)}${bodyTruncated ? ' (truncated)' : ''}`;
  return `${code} ${paint(io, 'dim', `${durationMs} ms · ${size}`)}`;
}

export function describePlan(plan: ReplayPlan): string {
  return `${plan.method} ${plan.url}`;
}

function multipartText(io: Io, d: CapturedRequestDetail): string {
  const { parts, truncated } = d.body.multipart!;
  const lines = [
    paint(
      io,
      'dim',
      `multipart, ${parts.length} part${parts.length === 1 ? '' : 's'}${truncated ? ' shown' : ''}`,
    ),
  ];
  parts.forEach((part, i) => {
    const meta = [
      part.filename && `file ${part.filename}`,
      part.contentType,
      formatBytes(part.sizeBytes),
    ]
      .filter(Boolean)
      .join('  ');
    lines.push(
      `${paint(io, 'cyan', `[${i + 1}]`)} ${part.name ?? '(no name)'}  ${paint(io, 'dim', meta)}`,
    );
    const value =
      part.text === null
        ? paint(io, 'dim', '(binary, not shown)')
        : part.text === ''
          ? paint(io, 'dim', '(empty)')
          : part.text;
    lines.push(...value.split('\n').map((line) => `    ${line}`));
    if (part.textTruncated)
      lines.push(`    ${paint(io, 'dim', '… (cut, use --body-only for the full body)')}`);
  });
  return lines.join('\n');
}

function pretty(detail: CapturedRequestDetail): string {
  const { body } = detail;
  if (body.sizeBytes === 0) return '(no body)';
  if (body.encoding === 'base64')
    return `(binary, ${formatBytes(body.sizeBytes)}, base64)\n${body.raw}`;
  return body.isJson ? JSON.stringify(body.parsed, null, 2) : body.raw;
}

export function inspectText(io: Io, d: CapturedRequestDetail): string {
  const lines = [
    `${paint(io, 'bold', `${d.method} ${subPath(d.path, d.binId)}`)}  ${paint(io, 'dim', d.id)}`,
    paint(
      io,
      'dim',
      `${d.receivedAt}${d.source.ip ? `  from ${d.source.ip}` : ''}  ${formatBytes(d.body.sizeBytes)}`,
    ),
  ];
  const query = Object.entries(d.query);
  if (query.length) {
    lines.push('', paint(io, 'bold', 'Query'));
    for (const [k, vs] of query) for (const v of vs) lines.push(`  ${k} = ${v}`);
  }
  lines.push(
    '',
    paint(io, 'bold', d.headersRedacted ? 'Headers (sensitive values hidden)' : 'Headers'),
  );
  for (const [k, vs] of Object.entries(d.headers).sort(([a], [b]) => a.localeCompare(b))) {
    for (const v of vs) lines.push(`  ${paint(io, 'dim', `${k}:`)} ${v}`);
  }
  lines.push('', paint(io, 'bold', 'Body'), d.body.multipart ? multipartText(io, d) : pretty(d));
  return lines.join('\n');
}

/** The response half of a replay, in the same section style as inspect. */
export function replayResultText(io: Io, response: ReplayResponse): string {
  const lines = ['', paint(io, 'bold', 'Response headers')];
  const sorted = [...response.headers].sort(([a], [b]) => a.localeCompare(b));
  if (!sorted.length) lines.push('  (none)');
  for (const [name, value] of sorted) lines.push(`  ${paint(io, 'dim', `${name}:`)} ${value}`);

  lines.push('', paint(io, 'bold', 'Response body'));
  if (response.sizeBytes === 0) {
    lines.push('(no body)');
  } else if (response.bodyBinary) {
    lines.push(`(binary, ${formatBytes(response.sizeBytes)}, not shown)`);
  } else {
    let text = response.body;
    const trimmed = text.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Not valid JSON after all: print it as it came.
      }
    }
    lines.push(...text.split('\n'));
    if (response.bodyTruncated) {
      lines.push(
        paint(
          io,
          'dim',
          `… (truncated, only the first ${formatBytes(Buffer.byteLength(response.body))} shown)`,
        ),
      );
    }
  }
  return lines.join('\n');
}
