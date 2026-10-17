/**
 * Refuses to let the suite run against anything that is not clearly disposable.
 * Integration tests DELETE every row in hosts/properties/bookings/property_evidence, so this
 * fails closed: anything unparseable or unrecognised is rejected.
 *
 * Accepted: database name containing "test", OR the dev container
 * ("expressbnb") on a local host and a non-default port.
 */
export function assertDisposableDatabase(rawUrl: string | undefined): void {
  const refuse = (why: string): never => {
    throw new Error(
      `Refusing to run tests: ${why}. The integration tests delete all rows from hosts, ` +
        `properties, bookings and property_evidence. Point DATABASE_URL in apps/booking/.env at a disposable ` +
        `database (name containing "test", or the local Docker "expressbnb" on a non-5432 port).`,
    );
  };
  if (!rawUrl) return refuse("DATABASE_URL is not set");
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return refuse("DATABASE_URL could not be parsed");
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!name) return refuse("DATABASE_URL names no database");
  if (name.toLowerCase().includes("test")) return;
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  const port = url.port;
  if (name === "expressbnb" && local && port !== "" && port !== "5432") return;
  return refuse(`database "${name}" on ${url.hostname}:${port || "5432"} is not recognised as disposable`);
}
