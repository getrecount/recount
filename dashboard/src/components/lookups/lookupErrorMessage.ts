import type { LookupErrorKind } from '@/api/lookups';

// Portal members are told less: only the team can fix it.
export function lookupErrorMessage(
  error: LookupErrorKind,
  httpStatus: number | null,
  { portal }: { portal: boolean }
): string {
  if (portal) {
    return error === 'timeout'
      ? 'This took too long to load. Try again in a moment.'
      : "This couldn't be loaded right now.";
  }
  switch (error) {
    case 'timeout':
      return "The endpoint didn't answer within 5 seconds.";
    case 'unreachable':
      return "Couldn't get an answer from the endpoint. Check that it's reachable from this browser and allows Recount's requests (CORS).";
    case 'redirect':
      return `The endpoint answered with a redirect${httpStatus ? ` (${httpStatus})` : ''}. Lookups don't follow redirects.`;
    case 'rejected':
      return `The endpoint refused the request (${httpStatus}). Check that it accepts tokens for this lookup's audience.`;
    case 'http':
      return `The endpoint answered with an error (${httpStatus}).`;
    case 'too_large':
      return 'The response was larger than 256 KB.';
    case 'not_json':
      return "The response wasn't JSON.";
    case 'invalid':
      return "The response isn't in the format lookups show. It needs a list of sections, each with fields.";
  }
}
