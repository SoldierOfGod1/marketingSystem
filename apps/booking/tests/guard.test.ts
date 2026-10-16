import { describe, it, expect } from "vitest";
import { assertDisposableDatabase } from "./guard";

describe("disposable-database guard", () => {
  it("accepts the local dev container on a non-default port", () => {
    expect(() => assertDisposableDatabase("postgres://u:p@localhost:55434/expressbnb")).not.toThrow();
  });
  it("accepts a database whose name contains test", () => {
    expect(() => assertDisposableDatabase("postgres://u:p@db.example.com:5432/expressbnb_test")).not.toThrow();
  });
  it("rejects a production-looking database", () => {
    expect(() => assertDisposableDatabase("postgres://u:p@db.example.com:5432/expressbnb")).toThrow(/Refusing to run tests/);
  });
  it("rejects the default port even locally", () => {
    expect(() => assertDisposableDatabase("postgres://u:p@localhost:5432/expressbnb")).toThrow(/DATABASE_URL/);
  });
  it("rejects a remote host with the dev name and a odd port", () => {
    expect(() => assertDisposableDatabase("postgres://u:p@prod.example.com:55434/expressbnb")).toThrow();
  });
  it("fails closed on missing or unparseable URLs", () => {
    expect(() => assertDisposableDatabase(undefined)).toThrow(/not set/);
    expect(() => assertDisposableDatabase("not a url")).toThrow(/parsed/);
  });
});
