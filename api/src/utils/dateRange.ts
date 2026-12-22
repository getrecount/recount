import ApiError from '@/ApiError';

// A year including a leap day; anything longer is a mistake and expensive.
export const MAX_RANGE_DAYS = 366;

// Inclusive yyyy-MM-dd days.
export function checkDays(from: string, to: string) {
  if (to < from) {
    throw new ApiError('BadRequest', '"to" must be on or after "from"');
  }
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days > MAX_RANGE_DAYS) {
    throw new ApiError(
      'BadRequest',
      `"from" to "to" can cover at most ${MAX_RANGE_DAYS} days`
    );
  }
}
