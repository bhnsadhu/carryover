import assert from "node:assert/strict";
import { test } from "node:test";
import { withVerifiedSsl } from "../../src/server/db.ts";

test("always checks the database's certificate, and leaves a local database alone", () => {
  assert.equal(withVerifiedSsl("postgres://u:p@host/db?sslmode=require&channel_binding=require"), "postgres://u:p@host/db?sslmode=verify-full&channel_binding=require");
  assert.equal(withVerifiedSsl("postgres://u:p@host/db?a=1&sslmode=prefer"), "postgres://u:p@host/db?a=1&sslmode=verify-full");
  for (const url of ["postgres://u:p@localhost/db", "postgres://u:p@localhost/db?sslmode=disable", "postgres://u:p@host/db?sslmode=verify-full"]) {
    assert.equal(withVerifiedSsl(url), url);
  }
});
