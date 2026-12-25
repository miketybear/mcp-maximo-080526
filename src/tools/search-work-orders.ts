import { maximoClient } from "../maximo-client.js";
import { SearchWorkOrdersInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/**
 * Tool Behavior Rules:
 *
 * Filter selection guide:
 *   - location       → use when the user mentions an equipment tag or asset ID (fuzzy match)
 *   - tagScope       → both (default) also matches the Multi Assets list; result rows carry matchedBy
 *   - description    → use when the user mentions a job description keyword (fuzzy match)
 *   - status         → WAPPR/APPR/INPRG/SCHED/WMATL/CHKCOMP/COMP/CLOSE only; CAN is never valid
 *   - notCompleted   → set to true for 'backlog', 'open', 'not completed', 'outstanding', or 'pending' WO queries
 *                       (excludes CHKCOMP, COMP, CLOSE); do NOT combine with status
 *   - siteid         → use when restricted to a specific plant/site
 *   - bdpocdiscipline → MECH | E&I | PROD | RES; infer from user's team/department keywords
 *   - worktype       → PM | CM | General | PdM | Routine; infer from user's description of the job
 *   - wopriority     → '1'(Low) | '2'(Medium) | '3'(High) | '4'(Urgent)
 *   - schedFinishAfter / schedFinishBefore → use BOTH for a date range, resolve natural-language dates to ISO-8601
 *   - plusgsafetycrit → true for SCE / safety-critical WOs
 *   - plusgcomcrit   → true for PCE / production-critical WOs
 *   - funcfailure    → Y for functional failure WOs; blank in Maximo = not assessed
 *   - woclass        → always WORKORDER unless user asks for sub-tasks/activities
 *
 * General rules:
 *   - Prefer exact filters over keyword search whenever possible.
 *   - Combine filters when multiple constraints are present.
 *   - Avoid adding filters not explicitly or implicitly requested by the user.
 *   - For 'backlog' / 'not completed' / 'open' queries always use notCompleted=true, not a list of statuses.
 */
export const searchWorkOrders = defineTool({
  name: "search_work_orders",
  description:
    "Search Maximo Work Orders (WOs) by any combination of: equipment tag (location), " +
    "job description keyword (description), status, site (siteid), discipline/team (bdpocdiscipline), " +
    "work type (worktype), priority (wopriority), scheduled finish date range " +
    "(schedFinishAfter / schedFinishBefore), SCE flag (plusgsafetycrit), PCE flag (plusgcomcrit), " +
    "Functional Failure flag (funcfailure), " +
    "or WO class (woclass). " +
    "A tag is matched in the WO location AND in its Multi Assets list by default (tagScope='both'); " +
    "each row then has matchedBy = location | multiasset | both. " +
    "For counts / statistics about one tag use summarize_work_orders_by_tag instead. " +
    "Rows have funcfailure (Y / N) when it was assessed; a row without it is NOT assessed, never report it as 'no functional failure'. " +
    "Use notCompleted=true to filter for backlog / open / not-completed WOs. " +
    "Do NOT use this tool for Purchase Orders (POs) or Vendors. " +
    "Status CAN (Cancelled) is always excluded automatically — never specify it. " +
    "Pagination: The response includes responseInfo with totalCount, totalPages, and pagenum. " +
    "To fetch another page, call again with the same filters and set pageno to the desired page number.",
  inputSchema: SearchWorkOrdersInputSchema,
  errorLabel: "Error searching work orders",
  run: (args) => maximoClient.searchWorkOrders(args),
});
