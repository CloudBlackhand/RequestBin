'use client';

import {
  binResponseSchema,
  RESPONSE_LIMITS,
  type BinResponse,
  type BinResponseInput,
} from '@requestbin/shared';
import { Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Button, Dialog } from '../ui';

interface HeaderRow {
  name: string;
  value: string;
}

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-fg-subtle focus:border-accent focus:outline-none';

const toRows = (headers: Record<string, string>): HeaderRow[] =>
  Object.entries(headers).map(([name, value]) => ({ name, value }));

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function ResponseDialog({
  open,
  current,
  onSave,
  onReset,
  onClose,
}: {
  open: boolean;
  current: BinResponse | null;
  onSave: (input: BinResponseInput) => Promise<void>;
  onReset: () => Promise<void>;
  onClose: () => void;
}) {
  const [status, setStatus] = useState(String(current?.status ?? 200));
  const [rows, setRows] = useState<HeaderRow[]>(toRows(current?.headers ?? {}));
  const [body, setBody] = useState(current?.body ?? '');
  const [delay, setDelay] = useState(String(current?.delayMs ?? 0));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const bodyId = useId();

  const setRow = (index: number, patch: Partial<HeaderRow>) =>
    setRows((r) => r.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  async function run(action: 'save' | 'reset', task: () => Promise<void>) {
    setBusy(action);
    setErrors([]);
    try {
      await task();
      onClose();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Could not save the response.']);
    } finally {
      setBusy(null);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const headers: Record<string, string> = {};
    for (const { name, value } of rows) if (name.trim()) headers[name.trim()] = value;
    const input = { status: Number(status), headers, body, delayMs: Number(delay) };
    const parsed = binResponseSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => `${i.path.join('.') || 'response'}: ${i.message}`));
      return;
    }
    void run('save', () => onSave(input));
  }

  return (
    <Dialog open={open} onClose={onClose} title="Custom response" wide>
      <p className="mt-1.5 text-[13px] text-fg-muted">
        What the capture URL answers with. Requests are always recorded first. Served pages are
        sandboxed, so scripts in an HTML body do not run.
      </p>
      <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Status</span>
            <input
              type="number"
              inputMode="numeric"
              min={200}
              max={599}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              data-autofocus
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Delay (ms)</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={RESPONSE_LIMITS.maxDelayMs}
              step={50}
              value={delay}
              onChange={(e) => setDelay(e.target.value)}
              className={inputClass}
            />
          </label>
        </div>

        <fieldset>
          <legend className="mb-1 text-xs font-medium text-fg-muted">Headers</legend>
          <div className="space-y-2">
            {rows.map((row, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  aria-label={`Header ${i + 1} name`}
                  value={row.name}
                  onChange={(e) => setRow(i, { name: e.target.value })}
                  placeholder="content-type"
                  className={`${inputClass} font-mono text-[12.5px]`}
                />
                <input
                  aria-label={`Header ${i + 1} value`}
                  value={row.value}
                  onChange={(e) => setRow(i, { value: e.target.value })}
                  placeholder="application/json"
                  className={`${inputClass} font-mono text-[12.5px]`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove header ${i + 1}`}
                  onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
                >
                  <X className="size-3.5" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            className="mt-2"
            disabled={rows.length >= RESPONSE_LIMITS.maxHeaders}
            onClick={() => setRows((r) => [...r, { name: '', value: '' }])}
          >
            <Plus className="size-3.5" aria-hidden /> Add header
          </Button>
        </fieldset>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <label htmlFor={bodyId} className="font-medium text-fg-muted">
              Body
            </label>
            <span className="text-fg-subtle">
              {byteLength(body)} / {RESPONSE_LIMITS.maxBodyBytes} bytes
            </span>
          </div>
          <textarea
            id={bodyId}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            spellCheck={false}
            placeholder='{"ok":true}'
            className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 font-mono text-[12.5px] placeholder:text-fg-subtle focus:border-accent focus:outline-none"
          />
        </div>

        {errors.length > 0 && (
          <ul
            role="alert"
            className="space-y-0.5 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger"
          >
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={!current || busy !== null}
            loading={busy === 'reset'}
            onClick={() => void run('reset', onReset)}
          >
            Reset to default
          </Button>
          <div className="flex gap-2">
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy === 'save'}>
              Save response
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
