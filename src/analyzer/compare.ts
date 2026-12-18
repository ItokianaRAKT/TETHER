import type { Endpoint, TypeShape } from "./extract.js";

/**
 * `error` fails the Check Run (the frontend will break);
 * `warning` is reported but does not block the merge.
 */
export interface Issue {
  severity: "error" | "warning";
  message: string;
  file?: string;
}

/**
 * Does a backend route serve a frontend call?
 * The frontend path may carry a mount prefix the backend router does not see
 * (`/api/users` called, `router.get("/users")` mounted at `/api`), so the
 * backend path only has to match the end of the frontend path, segment by segment.
 */
export function routeMatches(call: Endpoint, route: Endpoint): boolean {
  if (call.method !== route.method) return false;
  const callSegments = call.path.split("/").filter(Boolean);
  const routeSegments = route.path.split("/").filter(Boolean);
  if (routeSegments.length > callSegments.length) return false;
  const tail = callSegments.slice(callSegments.length - routeSegments.length);
  return routeSegments.every((seg, i) => seg === tail[i] || seg === ":param" || tail[i] === ":param");
}

/** Every frontend call must hit an existing backend route. */
export function compareEndpoints(routes: Endpoint[], calls: Endpoint[]): Issue[] {
  if (routes.length === 0) {
    // Nothing detected usually means an unsupported routing style, not a missing API:
    // flagging every call as broken would just be noise.
    return calls.length === 0
      ? []
      : [{ severity: "warning", message: "No backend routes detected: endpoint checks were skipped." }];
  }
  return calls
    .filter((call) => !routes.some((route) => routeMatches(call, route)))
    .map((call) => ({
      severity: "error",
      message: `Frontend calls \`${call.method} ${call.path}\` but no backend route matches it.`,
      file: call.file,
    }));
}

/**
 * Compare types that share a name on both sides. The rules lean on what breaks
 * at runtime: the frontend relying on a field the backend never defines is an
 * error; the frontend ignoring or under-guarding a backend field is a warning.
 */
export function compareTypes(backend: TypeShape[], frontend: TypeShape[]): { issues: Issue[]; shared: number } {
  const issues: Issue[] = [];
  let shared = 0;
  for (const front of frontend) {
    const back = backend.find((b) => b.key === front.key);
    if (!back) continue;
    shared++;
    const label = `\`${front.name}\` ↔ \`${back.name}\``;
    for (const field of front.fields) {
      const match = back.fields.find((f) => f.name === field.name);
      if (!match) {
        issues.push({ severity: "error", message: `${label}: field \`${field.name}\` is missing in the backend.`, file: front.file });
      } else if (match.optional && !field.optional) {
        issues.push({
          severity: "warning",
          message: `${label}: field \`${field.name}\` is optional in the backend but required in the frontend.`,
          file: front.file,
        });
      }
    }
    for (const field of back.fields) {
      if (!field.optional && !front.fields.some((f) => f.name === field.name)) {
        issues.push({ severity: "warning", message: `${label}: backend field \`${field.name}\` is missing in the frontend.`, file: back.file });
      }
    }
  }
  return { issues, shared };
}
