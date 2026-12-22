export type ApiMetadata = {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type ApiSuccessResponse = {
  data: unknown;
  meta?: ApiMetadata;
};

export default function buildSuccessResponse(
  data: unknown,
  meta?: ApiMetadata
): ApiSuccessResponse {
  return {
    data,
    meta
  };
}

export function buildPaginationMeta(
  total: number,
  page: number,
  pageSize: number
): ApiMetadata {
  return {
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize)
  };
}
