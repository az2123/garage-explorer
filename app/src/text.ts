/** Text with characters that would break a Markdown table cell or list item made safe. */
export function plainText(s: string): string {
  return s.replace(/\|/g, '/').replace(/\r/g, '').trim();
}

/** All lower-case words of a query, for simple "every word appears" matching. */
export function tokens(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9.+-]+/)
    .filter((t) => t.length > 1);
}
