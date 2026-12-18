import { test } from "node:test";
import assert from "node:assert/strict";
import { extractEndpoints, extractTypes, normalizePath, typeKey } from "../src/analyzer/extract.js";

test("normalizes paths written in different styles", () => {
  assert.equal(normalizePath("/users/:id/"), "/users/:param");
  assert.equal(normalizePath("${API_URL}/users/${id}?full=1"), "/users/:param");
  assert.equal(normalizePath("https://api.example.com/users/{id}"), "/users/:param");
  assert.equal(normalizePath("env"), null);
});

test("extracts server routes and client calls", () => {
  const source = `
    router.get("/users", list);
    router.post('/users/:id', update);
    app.get("env");
    const user = await api.delete(\`/users/\${id}\`);
    await fetch(\`\${BASE}/orders\`, { headers: { a: "b" }, method: "PUT" });
    await fetch("/health");
  `;
  const endpoints = extractEndpoints(source, "f.ts").map((e) => `${e.method} ${e.path}`);
  assert.deepEqual(endpoints, [
    "GET /users",
    "POST /users/:param",
    "DELETE /users/:param",
    "PUT /orders",
    "GET /health",
  ]);
});

test("extracts interfaces, type aliases, classes and Zod schemas", () => {
  const source = `
    export interface User extends Base {
      id: string;
      email?: string; // comment: ignored
      address: { city: string; zip: string };
    }
    type Order = { total: number, note: string | undefined }
    export class CreateUserDto {
      @IsString() name!: string;
      @IsOptional()
      nickname?: string;
      constructor(private readonly x: number) {}
    }
    export const UserSchema = z.object({
      id: z.string(),
      email: z
        .string()
        .optional(),
    });
  `;
  const types = extractTypes(source, "f.ts").map((t) => [
    t.name,
    t.fields.map((f) => f.name + (f.optional ? "?" : "")).join(","),
  ]);
  assert.deepEqual(types, [
    ["User", "id,email?,address"],
    ["Order", "total,note?"],
    ["CreateUserDto", "name,nickname?"],
    ["UserSchema", "id,email?"],
  ]);
});

test("type keys ignore common suffixes and case", () => {
  assert.equal(typeKey("CreateUserDto"), typeKey("createUserSchema"));
});
