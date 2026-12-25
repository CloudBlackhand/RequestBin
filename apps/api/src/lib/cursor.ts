export const encodeCursor = (requestId: string): string =>
  Buffer.from(requestId, 'utf8').toString('base64url');

export function decodeCursor(cursor: string): string | null {
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  return /^req_[0-9a-z]+$/.test(id) ? id : null;
}
