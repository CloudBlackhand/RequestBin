'use client';

import type { CapturedRequestDetail } from '@requestbin/shared';
import { useId, useMemo, useState } from 'react';
import { planToCurl } from '@/lib/curl';
import {
  buildEditedRequest,
  initialEditor,
  targetToRemember,
  type EditorState,
} from '@/lib/replay-editor';
import { recallReplayTarget, rememberReplayTarget } from '@/lib/storage';
import { Button, CopyButton, Dialog } from '../ui';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-fg-subtle focus:border-accent focus:outline-none';
const areaClass =
  'w-full rounded-md border border-line-strong bg-surface px-3 py-2 font-mono text-[12.5px] placeholder:text-fg-subtle focus:border-accent focus:outline-none';

export function ReplayDialog({
  detail,
  captureUrl,
  onClose,
}: {
  detail: CapturedRequestDetail;
  captureUrl: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<EditorState>(() =>
    initialEditor(detail, captureUrl, recallReplayTarget()),
  );
  const ids = { url: useId(), method: useId(), headers: useId(), body: useId() };
  const set = (patch: Partial<EditorState>) => setState((s) => ({ ...s, ...patch }));

  const built = useMemo(
    () => buildEditedRequest(state, detail, captureUrl),
    [state, detail, captureUrl],
  );
  const noBody = ['GET', 'HEAD'].includes(state.method.trim().toUpperCase());
  const methods = METHODS.includes(state.method.toUpperCase())
    ? METHODS
    : [...METHODS, state.method];

  return (
    <Dialog open onClose={onClose} title="Edit and replay" wide>
      <p className="mt-1.5 text-[13px] text-fg-muted">
        Change anything, then copy the request as a cURL command and run it from your terminal.
        RequestBin never sends it for you, so <code>localhost</code> targets work.
      </p>
      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-[7.5rem_1fr] gap-3">
          <label className="block" htmlFor={ids.method}>
            <span className="mb-1 block text-xs font-medium text-fg-muted">Method</span>
            <select
              id={ids.method}
              value={state.method.toUpperCase()}
              onChange={(e) => set({ method: e.target.value })}
              className={inputClass}
            >
              {methods.map((m) => (
                <option key={m}>{m.toUpperCase()}</option>
              ))}
            </select>
          </label>
          <label className="block" htmlFor={ids.url}>
            <span className="mb-1 block text-xs font-medium text-fg-muted">Send to</span>
            <input
              id={ids.url}
              type="url"
              value={state.url}
              onChange={(e) => set({ url: e.target.value })}
              placeholder="http://localhost:3000/webhooks"
              spellCheck={false}
              data-autofocus
              className={inputClass}
            />
          </label>
        </div>

        <label className="block" htmlFor={ids.headers}>
          <span className="mb-1 block text-xs font-medium text-fg-muted">
            Headers, one per line
          </span>
          <textarea
            id={ids.headers}
            value={state.headersText}
            onChange={(e) => set({ headersText: e.target.value })}
            rows={5}
            spellCheck={false}
            placeholder="content-type: application/json"
            className={areaClass}
          />
        </label>
        {state.skippedSensitive.length > 0 && (
          <p className="-mt-2 text-[11px] text-fg-subtle">
            Left out because they are credentials: {state.skippedSensitive.join(', ')}. Add a header
            line if the target needs one.
          </p>
        )}

        <label className="block" htmlFor={ids.body}>
          <span className="mb-1 block text-xs font-medium text-fg-muted">Body</span>
          {state.binaryBody ? (
            <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg-muted">
              Binary body, {detail.body.sizeBytes} bytes, sent unchanged.
            </p>
          ) : (
            <textarea
              id={ids.body}
              value={noBody ? '' : state.bodyText}
              onChange={(e) => set({ bodyText: e.target.value })}
              rows={7}
              disabled={noBody}
              spellCheck={false}
              placeholder={noBody ? 'GET and HEAD requests carry no body.' : ''}
              className={`${areaClass} disabled:opacity-60`}
            />
          )}
        </label>

        {built.ok ? (
          <pre
            aria-label="cURL command"
            className="max-h-40 overflow-auto rounded-md border border-line bg-surface-2 p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-all"
          >
            {planToCurl(built.plan)}
          </pre>
        ) : (
          <p role="alert" className="text-[13px] text-danger">
            {built.error}
          </p>
        )}
        <p className="text-[11px] text-fg-subtle">
          The command carries an <code>x-requestbin-replay</code> header so a second bin can tell it
          is a replay. The terminal alternative is <code>requestbin replay</code>.
        </p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Close</Button>
        {built.ok ? (
          <CopyButton
            text={() => {
              rememberReplayTarget(targetToRemember(state.url, detail));
              return planToCurl(built.plan);
            }}
            label="Copy as cURL"
            variant="primary"
            size="md"
          />
        ) : (
          <Button variant="primary" size="md" disabled>
            Copy as cURL
          </Button>
        )}
      </div>
    </Dialog>
  );
}
