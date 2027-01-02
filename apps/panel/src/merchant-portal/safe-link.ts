/** Only an http(s) link from the API is ever made clickable. */
export function safeLink(url: string | null | undefined): string | null {
  return typeof url === 'string' && /^https?:\/\//iu.test(url) ? url : null;
}
