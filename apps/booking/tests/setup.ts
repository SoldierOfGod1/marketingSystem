// Loads apps/booking/.env so DATABASE_URL is set before any module reads it,
// then refuses to continue unless the target database is disposable.
import "dotenv/config";
import { assertDisposableDatabase } from "./guard";

assertDisposableDatabase(process.env.DATABASE_URL);
