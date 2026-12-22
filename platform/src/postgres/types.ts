// Just what this package needs of pg, so PGlite can stand in for tests.

export type QueryResult<T> = { rows: T[]; rowCount?: number | null };

export type Queryable = {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<T>>;
};

export type PoolClientLike = Queryable & {
  // true (or an error) destroys the connection instead of returning it to the
  // pool.
  release(destroy?: boolean | Error): void;
};

export type PoolLike = { connect(): Promise<PoolClientLike> };
