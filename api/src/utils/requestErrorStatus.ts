// The 4xx for an error Express or its body parsers raise about a request they
// can't read, such as malformed JSON; null for anything else. A 4xx `status`
// alone isn't enough: errors from calls we make to other services have one too.
export default function requestErrorStatus(err: Error): number | null {
  const { type, status, expose } = err as Error & {
    type?: string;
    status?: number;
    expose?: boolean;
  };
  // checkQuota throws a plain 413.
  if (type === 'entity.too.large' || status === 413) {
    return 413;
  }
  const isClientError = status !== undefined && status >= 400 && status < 500;
  // body-parser's errors have `expose`; the router's, for a URL it can't
  // decode, are URIErrors.
  return isClientError && (expose === true || err instanceof URIError)
    ? status
    : null;
}
