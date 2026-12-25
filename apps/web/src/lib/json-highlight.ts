export type TokenKind = 'key' | 'string' | 'number' | 'bool' | 'null' | 'punct' | 'space';

export interface JsonToken {
  kind: TokenKind;
  text: string;
}

const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\bnull\b|([{}[\],:])|(\s+)/gy;

/**
 * Splits JSON text into tokens for rendering as React text nodes. Input that is not
 * tokenizable falls through as plain text, so nothing is ever dropped or interpreted.
 */
export function tokenizeJson(text: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let pos = 0;
  TOKEN.lastIndex = 0;
  while (pos < text.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(text);
    if (!m) {
      tokens.push({ kind: 'punct', text: text.slice(pos) });
      break;
    }
    pos = TOKEN.lastIndex;
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        tokens.push({ kind: 'key', text: m[1] });
        tokens.push({ kind: 'punct', text: m[2] });
      } else tokens.push({ kind: 'string', text: m[1] });
    } else if (m[3] !== undefined) tokens.push({ kind: 'number', text: m[3] });
    else if (m[4] !== undefined) tokens.push({ kind: 'bool', text: m[4] });
    else if (m[5] !== undefined) tokens.push({ kind: 'punct', text: m[5] });
    else if (m[6] !== undefined) tokens.push({ kind: 'space', text: m[6] });
    else tokens.push({ kind: 'null', text: m[0] });
  }
  return tokens;
}

export function prettyJson(raw: string, parsed: unknown): string {
  try {
    return JSON.stringify(parsed, null, 2) ?? raw;
  } catch {
    return raw;
  }
}
