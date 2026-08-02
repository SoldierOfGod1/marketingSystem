/**
 * Row-mapping helpers.
 *
 * Postgres returns Date objects for timestamptz, but the domain types have
 * always exposed ISO strings. These keep that contract so the API response
 * shape does not change under the migration.
 */

export function isoRequired(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function iso(value: Date | string | null): string | null {
  return value === null ? null : isoRequired(value);
}
