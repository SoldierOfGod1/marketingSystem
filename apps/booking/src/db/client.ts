import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
export { sql } from "drizzle-orm";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const queryClient = postgres(url, { max: 10 });
export const db = drizzle(queryClient);
