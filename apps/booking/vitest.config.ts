import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Integration tests touch one shared database; running them in parallel
    // makes them flake against each other rather than against the code.
    fileParallelism: false,
    // Loads .env (DATABASE_URL) before any test module imports the db client.
    setupFiles: ["./tests/setup.ts"],
  },
});
