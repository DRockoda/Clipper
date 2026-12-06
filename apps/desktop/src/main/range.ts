/** Parses a single `bytes=` range. Returns null for no/unsupported header, 'invalid' if unsatisfiable. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, rawStart = '', rawEnd = ''] = m;
  let start: number;
  let end: number;
  if (rawStart === '' && rawEnd === '') return 'invalid';
  if (rawStart === '') {
    // Suffix range: last N bytes.
    const n = Number(rawEnd);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}
