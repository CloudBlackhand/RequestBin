'use client';

import { useRef, useState } from 'react';
import { exportBin, type ExportFormat } from '@/lib/download';
import { collectBin, ExportCancelled } from '@/lib/export-bin';
import { Button, Dialog } from '../ui';

export function ExportDialog({
  binId,
  token,
  captureUrl,
  onClose,
}: {
  binId: string;
  token: string;
  captureUrl: string;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>('json');
  const [credentials, setCredentials] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = progress !== null;

  async function run() {
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setProgress({ done: 0, total: 0 });
    try {
      const details = await collectBin(binId, token, {
        redact: !credentials,
        signal: controller.signal,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      exportBin(details, binId, captureUrl, format, !credentials);
      onClose();
    } catch (err) {
      if (!(err instanceof ExportCancelled)) {
        setError(err instanceof Error ? err.message : 'The export failed.');
      }
      setProgress(null);
    }
  }

  function close() {
    abort.current?.abort();
    onClose();
  }

  return (
    <Dialog open onClose={close} title="Export requests">
      <p className="mt-1.5 text-[13px] text-fg-muted">
        Saves every request in this bin to a file, oldest first.
      </p>
      <fieldset className="mt-4 space-y-2" disabled={busy}>
        <legend className="mb-1 text-xs font-medium text-fg-muted">Format</legend>
        {(
          [
            ['json', 'JSON', 'Everything, as the API returns it.'],
            ['har', 'HAR', 'Opens in browser devtools, Postman and Insomnia.'],
          ] as const
        ).map(([value, label, hint]) => (
          <label key={value} className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input
              type="radio"
              name="export-format"
              checked={format === value}
              onChange={() => setFormat(value)}
              className="mt-0.5 accent-[var(--color-accent)]"
            />
            <span>
              {label} <span className="text-fg-subtle">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="mt-4 flex cursor-pointer items-start gap-2 text-[13px]">
        <input
          type="checkbox"
          checked={credentials}
          disabled={busy}
          onChange={(e) => setCredentials(e.target.checked)}
          className="mt-0.5 accent-[var(--color-accent)]"
        />
        <span>
          Include credentials
          <span className="block text-[11px] text-fg-subtle">
            Authorization, cookies and API keys are masked unless you tick this. The file then holds
            real secrets, so keep it private.
          </span>
        </span>
      </label>
      {busy && (
        <p role="status" className="mt-4 text-[13px] text-fg-muted">
          {progress.total === 0
            ? 'Reading the bin…'
            : `Reading request ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 text-[13px] text-danger">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={close}>{busy ? 'Cancel' : 'Close'}</Button>
        <Button variant="primary" size="md" onClick={run} loading={busy} data-autofocus>
          Export
        </Button>
      </div>
    </Dialog>
  );
}
