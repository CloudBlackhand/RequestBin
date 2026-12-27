import { toExportJson, toHar, type CapturedRequestDetail } from '@requestbin/shared';

export type ExportFormat = 'json' | 'har';

export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Saves one captured request exactly as loaded: redacted values stay redacted. */
export function exportRequest(
  detail: CapturedRequestDetail,
  captureUrl: string,
  format: ExportFormat,
): void {
  const document_ =
    format === 'har'
      ? toHar([detail], captureUrl)
      : toExportJson([detail], { binId: detail.binId, redacted: detail.headersRedacted });
  downloadText(
    `${detail.id}.${format}`,
    `${JSON.stringify(document_, null, 2)}\n`,
    'application/json',
  );
}

/** Saves a whole bin. `redacted` says whether credential headers were masked when it was read. */
export function exportBin(
  details: CapturedRequestDetail[],
  binId: string,
  captureUrl: string,
  format: ExportFormat,
  redacted: boolean,
): void {
  const doc =
    format === 'har' ? toHar(details, captureUrl) : toExportJson(details, { binId, redacted });
  downloadText(
    `${binId}.${format}`,
    `${JSON.stringify(doc, null, 2)}
`,
    'application/json',
  );
}
