# Maximo MCP Server — Agent Instructions

MCP server exposing IBM Maximo (BIENDONG POC) data — Work Orders, Purchase Orders, Purchase Requisitions, Vendors, People, Budget Codes, Exchange Rates — as **read-only** tools for Claude, ChatGPT and other MCP clients.

Production: `https://mcp-server1.biendongpoc.vn/mcp` (Docker + Nginx on Ubuntu, see [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)).

## Commands

```bash
npm run build        # tsc → dist/ (also the typecheck; there is no test suite yet)
npm start            # tsx src/index.ts (dev)
npm run start:prod   # node dist/index.js
```

There is no `npm test`. Verify changes by building, starting the server on a spare port and calling it over HTTP:

```bash
AUTH_PROVIDER=static MCP_API_KEY=t PORT=3999 node dist/index.js
curl -s localhost:3999/mcp -H "Authorization: Bearer t" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Tool calls hit the **real** Maximo instance in `.env` — only call read-only tools when testing. For Entra ID testing, keep `AUTH_PROVIDER=entra-id` but set `DCR_STORE_PATH` to a temp file so test registrations do not pollute `data/dcr-clients.json`.

## Layout

| Path | Role |
|---|---|
| `src/index.ts` | Entry. `createServer()` is the factory: `createMcpHandler` + `toNodeHandler` call it per HTTP request (serves spec 2025-11-25 statelessly and 2026-07-28 natively); `serveStdio` uses it for `TRANSPORT=stdio`. Also sets `cacheHints` for `tools/list`. |
| `src/tools/define-tool.ts` | `defineTool({ name, description, inputSchema, errorLabel, run, annotations? })` — wraps result as JSON text, converts thrown errors to `isError`, defaults `readOnlyHint: true`. |
| `src/tools/index.ts` | `tools` array = the single registry. Adding a tool = new file + one line here. |
| `src/skills.ts`, `skills/<name>/SKILL.md` | Skills over MCP: loads `skills/` at startup and attaches it to every server. Adding a skill = one new folder, no code. |
| `src/maximo-client.ts` | Maximo REST client. `query(objectStructure, { where, select, orderBy, limit, pageno }, zodSchema)`. |
| `src/worklog-refs.ts` | Extracts PR / MSR, PO and contract numbers from WO log and description text (pure functions). |
| `src/types/*.ts` | Zod input shapes (shared by tool + client) and response schemas; re-exported from `types/index.ts`. |
| `src/constants.ts` | Enum values (WO/PO status, discipline, worktype, priority). |
| `src/auth.ts` | Bearer middleware: static `MCP_API_KEY` or Entra ID JWT (jose). |
| `src/oauth-proxy.ts` | Entra ID OAuth proxy: RFC 9728/8414 metadata, `/register` (DCR), `/authorize`, `/token`, CORS. |
| `src/dcr.ts` | DCR client store persisted to `DCR_STORE_PATH`. |
| `src/config.ts` | All env vars. Never hardcode URLs, keys or tenant IDs elsewhere. |

How to add a tool: [adding_tools_guide.md](adding_tools_guide.md). SDK v2 upgrade: [PLAN.md](PLAN.md), [TASKS.md](TASKS.md).

## Rules

- **OSLC injection:** every user-supplied value in `oslc.where` must go through `q()` (exact) or `like()` (contains) in `maximo-client.ts`. Never interpolate raw strings.
- **Never return cancelled records:** `CAN` is excluded from status enums and POs always add `status!="CAN"`. Keep it that way. Same for Action Tracking (`status!="CAN"`) and Investigations (`status!="CANCELED"`).
- **Action Tracking / Investigations:** object structures `REP_PLUSGACT` (WORKORDER, woclass ACTTRACK, key `wonum`) and `REP_PLUSGINV` (TICKET, class INVESTIGATION, key `ticketid`); most data is in custom `hse_*` fields. Links go through RELATEDRECORD: read with `rel.relatedrecord{...}`, filter with `relatedrecord.relatedreckey=`. OSLC `where` has no `or`: free-text search uses `oslc.searchTerms` + `searchAttributes` (the `search` option of `query()`).
- POs: results go through `filterLatestApprovedRevisions` (one row per PONUM). Keep this for any new PO query.
- **Blanket contracts** (`get_blanket_contract`): object structure `MXAPIPC` (not `MXCONTRACT`). Contract value = `maxvol` of the revision in force (APPR / PNDREV / SUSPND / CLOSE). `totalcost` is only the sum of contract lines. Users name a contract by `formno` (e.g. `BD-OPS-2024-051`), not `contractnum` (`H1310xxxx`). Release POs link through PO `contractrefnum` / `contractrefrev` / `contractrefid`; count them across all contract revisions.
- **Purchase Requisitions** (`search_purchase_requisitions`, `get_purchase_requisition`, `trace_procurement_chain`, `summarize_purchase_requisitions`): object structure `MXAPIPR`, key `prnum`; users quote `formno` (`MSR-26-12-007`). Type is `pr3` (MSR / SOR / COR), technical PIC is `offtechpic`. Statuses are BDPOC synonyms of PRSTATUS, grouped in `PR_STATUS_GROUPS` (`constants.ts`). Exclude `CAN` but **keep `TBPROCEED`** ("handled on another PR / PO") and always return its last memo.
- PR memos live in `rel.wftransaction{transdate,personid,memo}`; `PRSTATUS.memo` is empty. PR lines link to the PO with `prline.ponum` / `polinenum` and to the WO with `prline.wonum2`. PO → PR can only be queried from the PR side (`mxpodetails` rejects `poline.prnum`).
- Contract figures must match Maximo **Purchase Contracts > View Release Costs**: committed = releases in APPR / INPRG / CLOSE, but a **CLOSEd PO counts only its received cost** (sum of `poline.receivedtotalcost`), because its unreceived balance goes back to the contract. Remaining = `maxvol` − committed. Summing `totalcost` overstates usage.
- **Functional failure** (`funcfailure` on WOs, filter of `search_work_orders`): custom text field `Y` / `N`, not a boolean. Blank = not assessed (most PMs, about half of the CMs); never report blank as "no".
- **WO procurement references** (`procurementRefs` in `get_work_order`, **WMATL only**; `src/worklog-refs.ts`): PR / MSR, PO and contract numbers quoted in all log entries and in the WO description (`sources` = log / description). PR, PO and WO keys overlap (`H13108685` exists as all three), so the type comes from the label in the text ("PR", "PO", "WO"), never from a lookup; an unlabelled key is `UNKNOWN`. Keep `context`: logs also say "not purchased under …".
- **Budget codes** (`get_budget_code`): object structure `oslcmxbudget` (XBGTSUMMARY), no `status` attribute. Never return the amounts typed on a parent code (`haschild`): they are unreliable. `budgetRollUp` replaces them with the sum of the detail codes below, and reports codes whose parent does not exist in `notIncluded`.
- **People** (`search_person`): object structure `MXAPIPERSON`, key `personid`. Work-related fields only (`PERSON_SELECT`): never return birth date, gender, address, phone, staff ID or card fields. Statuses ACTIVE / INACTIVE / LEFT; names are mostly stored without accents. `wlocation` cannot be used in `where` (searchType NONE). Shared positions (OIM, ENISUP) are also PERSON records.
- **Spare parts** (`get_spare_parts_by_tag`): object structure `MXAPIASSETSPARE` (ASSET root, filtered by `location`), parts read with `rel.sparepart{...}`. This is the list registered on the asset, not usage (`matusetrans`) or WO plan (`wpmaterial`). An empty list means "not registered in Maximo", never "no spare parts"; spares of a train can sit on another tag (engine `HT-DE-8010A` vs pump `HT-P-8010A`).
- Keep `oslc.select` lean — only the fields the tool needs. Always `lean=1` (done in `fetchMaximo`).
- Tool `description` and `.describe()` texts are prompts for the LLM: say when to use / not use the tool, give examples, explain pagination. They matter more than code style.
- **Skills** (`skills/`): workflows that combine several tools; facts about one tool stay in its `description`, because clients without skill support only see the tools. Folder name = frontmatter `name` (lowercase, hyphens). When a tool is renamed or its result changes, update the skills that name it. Skill files are public in this repo: no real Maximo data. Claude ignores `allowed-tools`, `model` and `hooks` in served skills.
- Tools are read-only. A write tool needs explicit `annotations` (`readOnlyHint: false`) and a separate client method (POST + `x-method-override: PATCH`); confirm with the user before adding one.
- Follow the Maximo REST docs when building new queries: https://ibm-maximo-dev.github.io/maximo-restapi-documentation/
- Stdio mode: log to `stderr` only (`console.error`); stdout is the protocol channel.
- MCP SDK v2: `@modelcontextprotocol/server` + `@modelcontextprotocol/node`, pinned to exact versions — read the changelog before bumping.
- Zod v4 only (`zod ^4`, ≥ 4.2). Tools declare raw shapes; `defineTool` wraps them in `z.object()`.
- `req.auth` is reserved: `toNodeHandler` forwards it as MCP `AuthInfo`. JWT claims live in `res.locals.jwtClaims`.

## OAuth / Entra ID gotchas (easy to regress)

- Metadata routes must match the **path-aware** form `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server/mcp` (regex routes) — Claude's cloud requests these first.
- AS metadata `issuer` must equal `MCP_SERVER_BASE_URL` (the URL advertised in `authorization_servers`).
- `/authorize` and `/token` swap the DCR `client_id` for `AZURE_PROXY_CLIENT_ID` (+ secret on `/token`). Also accept the real proxy client_id directly (Claude "Advanced settings" static Client ID). Do not forward the client's `Authorization` header to Entra.
- Token-shaped failures (bad claims/signature/kid/alg) must return **401**, not 500 — clients only re-auth on 401.
- OAuth endpoints need CORS incl. `OPTIONS` preflight (`app.options(...)` in `oauth-proxy.ts`).
- DCR registrations must persist across restarts (`data/` volume in docker-compose).
- `/register` issues a `client_secret` (+ `client_secret_expires_at: 0`) unless the client sends `token_endpoint_auth_method: "none"`; omitted defaults to `client_secret_basic` (RFC 7591). Teams / M365 Copilot rejects a response without `client_secret`; Claude and ChatGPT send `"none"`. Only the SHA-256 hash is stored. `/token` checks the secret (Basic or body) only for registrations that have a hash, and returns 401 `invalid_client` on failure.

## Deployment

- Nginx vhost and log files are named `mxm-mcp-server` even though the domain is `mcp-server1` — do not "fix" the names.
- Server folders (`~/mcp-maximo/` on the host): production runs from `mcp-maximo-v2` (SDK v2, tracks `main`). `mcp-maximo-080526` is the stopped SDK v1 deploy, kept for rollback. A major release goes in a new folder, not an in-place upgrade.
- Both folders share `container_name` and port `127.0.0.1:3030`, so only one runs at a time. Switch by running `docker compose down` in one and `up -d` in the other; Nginx is unchanged.
- The DCR volume is per folder (`<folder>_dcr-data`). Copy it into the new folder before the first `up`, or every client must re-register. Never use `down -v`.
- Redeploy: in `mcp-maximo-v2`, `git pull` then `docker compose up -d --build`, then check `/health` and reconnect a client. Details in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md); Entra app registration in [azure-guide.md](azure-guide.md).

## Git

- Work on a branch, not `main`, for anything beyond docs. Commit only when asked.
- `.env`, `data/` and DCR files contain secrets / client registrations — never commit them.
