// Removes what a URL can carry that mustn't be logged: the query string and
// invitation tokens. Ignores case, as Express does when matching routes.
export default function scrubUrl(url: string): string {
  return url.split('?')[0].replace(/(\/token\/)[^/]+/i, '$1[redacted]');
}
