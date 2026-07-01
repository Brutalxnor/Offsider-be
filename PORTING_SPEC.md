# Next.js API route → Express router conversion spec

You convert files from the ORIGINAL Next.js app at
`/Users/primesoftworks/Desktop/PrimeSoftworks_GSCRM/src/app/api/<x>/route.ts`
into Express routers at
`/Users/primesoftworks/Desktop/PrimeSoftworks_GSCRM_vite/backend/src/routes/<name>.ts`.

**Port the business logic FAITHFULLY and verbatim** — same queries, same role
checks, same validation, same status codes, same response shapes. Only the
framework plumbing changes. Do NOT simplify or "improve" logic.

Read `backend/src/routes/leads.ts` first — it is the canonical model.

## Project conventions
- ESM modules, `"type": "module"`. Local imports MUST end in `.js`
  (e.g. `import { requireAuth } from "../middleware/auth.js"`).
- Each file: `import { Router, type Request, type Response } from "express";`
  then `const router = Router();` ... `export default router;`.

## Auth (top of nearly every Next route)
The Next routes begin with:
```ts
const supabase = await createClient();
const { data: { user }, error: authError } = await supabase.auth.getUser();
if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
const meta = user.user_metadata;
const roles = [meta.role, ...(meta.additional_roles || [])];
```
Replace ALL of that with middleware. At the top of the router file:
```ts
import { requireAuth } from "../middleware/auth.js";
router.use(requireAuth);
```
Then inside each handler use:
- `const supabase = req.supabase!;`  (user-scoped client, respects RLS)
- `const user = req.user!;`
- `const roles = req.roles!;`        (already `[role, ...additional_roles]`)
- `const meta = req.user!.user_metadata;`

## Import replacements
| Next import | Express import |
|---|---|
| `@/lib/supabase/server` (createClient) | use `req.supabase!` (no import) |
| `@/lib/supabase/supabaseAdmin` | `import { supabaseAdmin } from "../lib/supabase.js"` |
| `@/lib/supabase/client` (browser) | use `req.supabase!` if the route needs the user; else `supabaseAdmin` |
| `@/lib/services/notificationService` | `../lib/notificationService.js` |
| `@/lib/services/serverRoleService` | `../lib/serverRoleService.js` |
| `@/lib/services/timerService` | `../lib/timerService.js` |
| `@/types/<x>` | `../types/<x>.js` |
| `next/server` (NextRequest/NextResponse) | remove — use Express `req`/`res` |

## Request/response mapping
- `request.nextUrl.searchParams.get("x")` → `req.query.x as string | undefined`
  (numbers: `parseInt((req.query.x as string) || "1")`).
- `await request.json()` → `req.body` (express.json() is already enabled).
- Dynamic segment `[id]`: Next passes `{ params }` (a Promise) as 2nd arg and does
  `const { id } = await params;`. In Express use a path param: define the route as
  `router.get("/:id", ...)` and read `req.params.id`.
- `NextResponse.json(obj, { status: n })` → `return res.status(n).json(obj);`
- `NextResponse.json(obj)` (no status) → `return res.json(obj);`
- `new NextResponse(null, { status: 204 })` → `return res.status(204).end();`
- `NextResponse.redirect(url)` → `return res.redirect(url);`
- Keep every `try/catch` and `console.error` exactly as-is.

## HTTP methods
Each exported `GET/POST/PUT/PATCH/DELETE` function → `router.<method>(path, async (req, res) => {...})`.
The router is mounted at its resource base (told to you per file), so the base
resource path is `"/"`. Sub-resources use their sub-path (e.g. `/timer`, `/summary`).

## Cron routes (cron/*)
These do NOT use Supabase user auth. They check a secret:
`request.headers.get("authorization") === \`Bearer ${process.env.CRON_SECRET}\``.
Do NOT add `requireAuth` to cron routers. Preserve the original secret check using
`req.headers.authorization`. Use `supabaseAdmin` for their queries.

## Output
Create the target file(s). At the end, report: the files you created, the exact
`app.use("/api/...", <import>)` mount line(s) for each, and any npm packages the
code imports that aren't already in package.json (express, cors, dotenv,
@supabase/supabase-js, nodemailer, date-fns, date-fns-tz, jspdf, ws are present).
Do NOT edit `src/index.ts` — the orchestrator wires the mounts.
