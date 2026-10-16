/**
 * The Postgres SQLSTATE behind a failed query. Drizzle wraps driver errors in
 * DrizzleQueryError, so the code sits on `.cause.code`; a bare driver error
 * carries it on `.code`.
 */
export function sqlState(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } } | null | undefined;
  return e?.cause?.code ?? e?.code;
}
