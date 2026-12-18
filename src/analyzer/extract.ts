/**
 * Static extraction of the API surface from TypeScript source text.
 *
 * Why regexes and not the TypeScript compiler API: contract files follow a
 * few very regular shapes (router.get("/x"), interface X {}, z.object({})),
 * and regexes keep this module dependency-free and easy to read. Anything
 * subtler is left to the optional LLM review.
 * shortcut: no AST, so decorator routes (NestJS @Get) and computed paths are not detected; switch to the TS compiler API if needed.
 */

export interface Endpoint {
  method: string;
  path: string;
  file: string;
}

export interface Field {
  name: string;
  optional: boolean;
}

export interface TypeShape {
  /** Normalized name used for matching ("CreateUserDto" -> "createuser"). */
  key: string;
  name: string;
  fields: Field[];
  file: string;
}

// `router.get("/users")`, `app.post(...)`, and `axios.get(...)` / `api.get(...)` on the client.
const METHOD_CALL = /\b\w+\.(get|post|put|patch|delete)\(\s*(['"`])(.+?)\2/gi;
// `fetch("/users", { method: "POST" })`: the method, if any, is read just after.
const FETCH_CALL = /\bfetch\(\s*(['"`])(.+?)\1/g;

export function extractEndpoints(source: string, file: string): Endpoint[] {
  const endpoints: Endpoint[] = [];
  for (const m of source.matchAll(METHOD_CALL)) {
    const path = normalizePath(m[3] ?? "");
    if (path) endpoints.push({ method: (m[1] ?? "").toUpperCase(), path, file });
  }
  for (const m of source.matchAll(FETCH_CALL)) {
    const path = normalizePath(m[2] ?? "");
    if (!path) continue;
    // Look for `method:` in the options object, without running into the next fetch call.
    const after = source.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 300).split("fetch(")[0] ?? "";
    const method = /method:\s*['"`](\w+)['"`]/i.exec(after)?.[1] ?? "GET";
    endpoints.push({ method: method.toUpperCase(), path, file });
  }
  return endpoints;
}

/**
 * Bring paths written in different styles to one form so they can be compared:
 * `${API_URL}/users/${id}?x=1`, `/users/:id/` and `/users/{id}` all become `/users/:param`.
 * Returns null for strings that are not URL paths (e.g. Express `app.get("env")`).
 */
export function normalizePath(raw: string): string | null {
  const path = raw
    .replace(/^\$\{[^}]*\}/, "") // base URL variable
    .replace(/^https?:\/\/[^/]+/, "") // absolute URL
    .split("?")[0]!
    .replace(/\$\{[^}]*\}|:\w+|\{\w+\}/g, ":param")
    .replace(/\/+$/, "");
  if (!path.startsWith("/")) return raw.trim() === "/" ? "/" : null;
  return path;
}

const TYPE_DECLARATIONS: { pattern: RegExp; zod: boolean }[] = [
  { pattern: /\binterface\s+(\w+)(?:<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{/g, zod: false },
  { pattern: /\btype\s+(\w+)(?:<[^>]*>)?\s*=\s*\{/g, zod: false },
  { pattern: /\bclass\s+(\w+)[^{]*\{/g, zod: false },
  { pattern: /\b(?:const|let)\s+(\w+)\s*=\s*z\s*\.\s*object\(\s*\{/g, zod: true },
];

export function extractTypes(source: string, file: string): TypeShape[] {
  const types: TypeShape[] = [];
  for (const { pattern, zod } of TYPE_DECLARATIONS) {
    for (const m of source.matchAll(pattern)) {
      const name = m[1] ?? "";
      const body = matchingBraceBody(source, (m.index ?? 0) + m[0].length);
      types.push({ key: typeKey(name), name, fields: parseFields(body, zod), file });
    }
  }
  return types;
}

/** "CreateUserDto", "createUserSchema" and "CreateUser" all match each other. */
export function typeKey(name: string): string {
  return name.replace(/(Schema|Dto|DTO|Model)$/, "").toLowerCase();
}

/** Text between an opening brace (just before `start`) and its matching closing brace. */
function matchingBraceBody(source: string, start: number): string {
  let depth = 1;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i);
  }
  return source.slice(start);
}

const FIELD = /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:(?:readonly|public|private|protected)\s+)*['"]?(\w+)['"]?\s*([?!])?\s*:/;

function parseFields(body: string, zod: boolean): Field[] {
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  // Zod members span lines when chained (`z\n .string()`), so only commas separate them.
  const members = splitTopLevel(clean, zod ? "," : ",;\n");
  const fields: Field[] = [];
  for (const member of members) {
    const m = FIELD.exec(member);
    if (!m?.[1]) continue;
    const optional = m[2] === "?" || /\.(optional|nullish)\(\)|\|\s*undefined\b/.test(member);
    fields.push({ name: m[1], optional });
  }
  return fields;
}

/** Split on separators that are not nested inside (), [] or {}. */
function splitTopLevel(text: string, separators: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    if (depth === 0 && separators.includes(char)) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}
