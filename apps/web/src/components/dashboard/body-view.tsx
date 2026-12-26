'use client';

import type { CapturedRequestBody, MultipartBody } from '@requestbin/shared';
import { useMemo, useState } from 'react';
import { formatBytes } from '@/lib/format';
import { prettyJson, tokenizeJson, type TokenKind } from '@/lib/json-highlight';
import { CopyButton } from '../ui';

const MAX_RENDER_CHARS = 200_000;

const tokenColor: Record<TokenKind, string> = {
  key: 'var(--code-key)',
  string: 'var(--code-string)',
  number: 'var(--code-number)',
  bool: 'var(--code-bool)',
  null: 'var(--code-null)',
  punct: 'var(--code-punct)',
  space: 'inherit',
};

export function CodeBlock({ children, label }: { children: string; label: string }) {
  const [full, setFull] = useState(false);
  const truncated = !full && children.length > MAX_RENDER_CHARS;
  const text = truncated ? children.slice(0, MAX_RENDER_CHARS) : children;
  return (
    <div>
      <pre
        tabIndex={0}
        aria-label={label}
        className="max-h-[28rem] overflow-auto rounded-lg bg-code-bg p-3.5 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-code-fg"
      >
        {text}
        {truncated && '…'}
      </pre>
      {truncated && (
        <p className="mt-2 text-xs text-fg-muted">
          Showing the first {MAX_RENDER_CHARS.toLocaleString()} characters.{' '}
          <button className="cursor-pointer text-accent underline" onClick={() => setFull(true)}>
            Show all
          </button>
        </p>
      )}
    </div>
  );
}

export function JsonBlock({ raw, parsed }: { raw: string; parsed: unknown }) {
  const text = useMemo(() => prettyJson(raw, parsed), [raw, parsed]);
  const tooLarge = text.length > MAX_RENDER_CHARS;
  const tokens = useMemo(() => (tooLarge ? [] : tokenizeJson(text)), [text, tooLarge]);
  if (tooLarge) return <CodeBlock label="JSON body">{text}</CodeBlock>;
  return (
    <pre
      tabIndex={0}
      aria-label="Formatted JSON body"
      className="max-h-[28rem] overflow-auto rounded-lg bg-code-bg p-3.5 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-code-fg"
    >
      {tokens.map((t, i) => (
        <span key={i} style={{ color: tokenColor[t.kind] }}>
          {t.text}
        </span>
      ))}
    </pre>
  );
}

type Tab = 'pretty' | 'form' | 'parts' | 'raw';

export function parseForm(raw: string): [string, string][] {
  return [...new URLSearchParams(raw)];
}

export function PartsView({ multipart }: { multipart: MultipartBody }) {
  if (multipart.parts.length === 0) {
    return <p className="px-1 py-2 text-[13px] text-fg-muted">This multipart body has no parts.</p>;
  }
  return (
    <div>
      <ul className="space-y-2">
        {multipart.parts.map((part, i) => (
          <li key={i} className="overflow-hidden rounded-lg border border-line">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-surface-2 px-3 py-2 text-[12.5px]">
              <span className="font-mono font-semibold break-all">{part.name ?? '(no name)'}</span>
              {part.filename !== null && (
                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] break-all text-accent">
                  {part.filename || '(empty filename)'}
                </span>
              )}
              {part.contentType && <span className="text-fg-muted">{part.contentType}</span>}
              <span className="ml-auto text-fg-subtle">{formatBytes(part.sizeBytes)}</span>
            </div>
            <div className="p-2">
              {part.text !== null ? (
                part.text === '' ? (
                  <p className="px-1.5 py-1 text-[13px] text-fg-subtle">(empty)</p>
                ) : (
                  <>
                    <CodeBlock label={'Value of ' + (part.name ?? 'part ' + (i + 1))}>
                      {part.text}
                    </CodeBlock>
                    {part.textTruncated && (
                      <p className="mt-1.5 px-1 text-xs text-fg-muted">
                        Showing the start of a larger value. The Raw tab has the full body.
                      </p>
                    )}
                  </>
                )
              ) : (
                <p className="px-1.5 py-1 text-[13px] text-fg-muted">
                  Binary content, {formatBytes(part.sizeBytes)}. Not shown.
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {multipart.truncated && (
        <p className="mt-2 text-xs text-fg-muted">
          Showing the first {multipart.parts.length} parts.
        </p>
      )}
    </div>
  );
}

export function BodyView({
  body,
  contentType,
}: {
  body: CapturedRequestBody;
  contentType: string | null;
}) {
  const isForm =
    body.encoding === 'utf8' && /^application\/x-www-form-urlencoded/i.test(contentType ?? '');
  const tabs = useMemo<{ id: Tab; label: string }[]>(
    () => [
      ...(body.isJson ? [{ id: 'pretty' as const, label: 'Pretty' }] : []),
      ...(isForm ? [{ id: 'form' as const, label: 'Form' }] : []),
      ...(body.multipart
        ? [{ id: 'parts' as const, label: 'Parts (' + body.multipart.parts.length + ')' }]
        : []),
      { id: 'raw' as const, label: 'Raw' },
    ],
    [body.isJson, isForm, body.multipart],
  );
  const [tab, setTab] = useState<Tab>(tabs[0]!.id);
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]!.id;

  if (body.sizeBytes === 0) {
    return <p className="px-1 py-2 text-[13px] text-fg-muted">This request has no body.</p>;
  }

  const copyText =
    active === 'pretty'
      ? prettyJson(body.raw, body.parsed)
      : active === 'parts' && body.multipart
        ? body.multipart.parts
            .map(
              (p) =>
                (p.name ?? '') + ': ' + (p.text ?? '(binary ' + formatBytes(p.sizeBytes) + ')'),
            )
            .join('\n')
        : body.raw;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Body format"
          className="inline-flex rounded-md bg-surface-3 p-0.5"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={active === t.id}
              onClick={() => setTab(t.id)}
              className={`h-6 cursor-pointer rounded px-2.5 text-xs font-medium ${
                active === t.id ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <CopyButton text={copyText} label="Copy body" />
      </div>
      {active === 'raw' && body.encoding === 'base64' && (
        <p className="mb-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          Binary or non-UTF-8 content, shown as base64.
        </p>
      )}
      {active === 'pretty' && <JsonBlock raw={body.raw} parsed={body.parsed} />}
      {active === 'raw' && <CodeBlock label="Raw body">{body.raw}</CodeBlock>}
      {active === 'parts' && body.multipart && <PartsView multipart={body.multipart} />}
      {active === 'form' && (
        <dl className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {parseForm(body.raw).map(([k, v], i) => (
            <div
              key={i}
              className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3 px-3 py-1.5 font-mono text-[12.5px]"
            >
              <dt className="break-all text-fg-muted">{k}</dt>
              <dd className="break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
