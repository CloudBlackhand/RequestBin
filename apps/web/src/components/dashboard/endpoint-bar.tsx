'use client';

import type { BinResponse } from '@requestbin/shared';
import { Download, Share2, SlidersHorizontal, Terminal, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { sampleCurl } from '@/lib/curl';
import { Button, CopyButton } from '../ui';

export function EndpointBar({
  captureUrl,
  accessLink,
  requestCount,
  response,
  onEditResponse,
  onExport,
  onShare,
  onClear,
  onDelete,
}: {
  captureUrl: string;
  /** null for workspace bins: the link would carry the account credential. */
  accessLink: string | null;
  requestCount: number;
  response: BinResponse | null;
  onEditResponse: () => void;
  onExport: () => void;
  onShare: () => void;
  onClear: () => void;
  onDelete: () => void;
}) {
  const [showCurl, setShowCurl] = useState(false);
  return (
    <div className="border-b border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 flex-1 basis-80 items-center overflow-hidden rounded-md border border-line-strong bg-surface-2">
          <span className="border-r border-line-strong px-2.5 text-[11px] font-semibold tracking-wide text-fg-muted uppercase">
            Endpoint
          </span>
          <input
            readOnly
            value={captureUrl}
            aria-label="Capture URL"
            onFocus={(e) => e.currentTarget.select()}
            className="h-8 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[12.5px] focus:outline-none"
          />
          <CopyButton
            text={captureUrl}
            label="Copy URL"
            variant="primary"
            size="md"
            className="m-0.5 rounded"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => setShowCurl((v) => !v)} aria-expanded={showCurl}>
            <Terminal className="size-3.5" aria-hidden /> curl
          </Button>
          <Button
            onClick={onEditResponse}
            aria-label={response ? `Custom response: ${response.status}` : 'Custom response'}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Response
            {response && (
              <span className="rounded bg-accent-soft px-1 font-mono text-[11px] text-accent">
                {response.status}
              </span>
            )}
          </Button>
          {accessLink && (
            <CopyButton text={accessLink} label="Access link" size="md" variant="secondary" />
          )}
          <Button onClick={onShare}>
            <Share2 className="size-3.5" aria-hidden /> Share
          </Button>
          <Button onClick={onExport} disabled={requestCount === 0}>
            <Download className="size-3.5" aria-hidden /> Export
          </Button>
          <Button onClick={onClear} disabled={requestCount === 0}>
            Clear
          </Button>
          <Button variant="danger" onClick={onDelete}>
            <Trash2 className="size-3.5" aria-hidden /> Delete
          </Button>
        </div>
      </div>
      {showCurl && (
        <div className="rb-pop border-t border-line bg-surface-2 px-4 py-3 sm:px-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-fg-muted">Send a test request</span>
            <span className="flex items-center gap-1">
              <CopyButton text={sampleCurl(captureUrl)} label="Copy" />
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setShowCurl(false)}
                aria-label="Close"
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </span>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-code-bg p-3 font-mono text-[12.5px] leading-relaxed text-code-fg">
            {sampleCurl(captureUrl)}
          </pre>
        </div>
      )}
    </div>
  );
}
