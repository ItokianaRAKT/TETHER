import { test } from "node:test";
import assert from "node:assert/strict";
import { compareEndpoints, compareTypes, routeMatches } from "../src/analyzer/compare.js";
import type { Endpoint, TypeShape } from "../src/analyzer/extract.js";

const ep = (method: string, path: string): Endpoint => ({ method, path, file: "f.ts" });

test("routes match through params and mount prefixes", () => {
  assert.ok(routeMatches(ep("GET", "/api/users/:param"), ep("GET", "/users/:param")));
  assert.ok(routeMatches(ep("GET", "/users/42"), ep("GET", "/users/:param")));
  assert.ok(!routeMatches(ep("POST", "/users"), ep("GET", "/users")));
  assert.ok(!routeMatches(ep("GET", "/users"), ep("GET", "/api/users")));
});

test("flags frontend calls without a backend route", () => {
  const issues = compareEndpoints([ep("GET", "/users")], [ep("GET", "/users"), ep("DELETE", "/users/:param")]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.severity, "error");
  assert.match(issues[0]?.message ?? "", /DELETE \/users\/:param/);
});

test("warns instead of failing when no backend route was detected", () => {
  assert.deepEqual(compareEndpoints([], []), []);
  assert.equal(compareEndpoints([], [ep("GET", "/x")])[0]?.severity, "warning");
});

test("compares fields of types sharing a name", () => {
  const shape = (name: string, fields: string): TypeShape => ({
    key: name.replace(/Dto|Schema/, "").toLowerCase(),
    name,
    file: "f.ts",
    fields: fields.split(",").map((f) => ({ name: f.replace("?", ""), optional: f.endsWith("?") })),
  });
  const { issues, shared } = compareTypes(
    [shape("UserDto", "id,email?,createdAt")],
    [shape("User", "id,email,avatar"), shape("Unrelated", "x")],
  );
  assert.equal(shared, 1);
  assert.deepEqual(
    issues.map((i) => `${i.severity}:${i.message.match(/`(\w+)`[^`]*$/)?.[1]}`),
    ["warning:email", "error:avatar", "warning:createdAt"],
  );
});
