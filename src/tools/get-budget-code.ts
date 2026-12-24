import { maximoClient } from "../maximo-client.js";
import { GetBudgetCodeInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Search budget codes (exact or partial match) and return approved / utilized / remaining amounts. */
export const getBudgetCode = defineTool({
  name: "get_budget_code",
  description:
    "Search Maximo Budget Codes (oslcmxbudget) by budget code — supports exact match (e.g. 'BD1-O3203-2026-01') " +
    "or partial match (e.g. 'BD1-O3203'). " +
    "Use this tool to look up budget details such as: " +
    "approved amount (budget approval, approvedamt), " +
    "utilized/committed amount (utilizedamt), " +
    "remaining submittable amount (budget remaining, uncommitted balance, sbmtremain), " +
    "description (what the budget is for), budget year, department code, and custodian. " +
    "Always show the description next to the budget code. Budget records have no status in Maximo, so results are not filtered by status. " +
    "haschild = true marks a parent (roll-up) code, false a detail code; parentcode links a detail code to its parent. " +
    "A search can return both levels: NEVER add a parent and its children together (double counting) — to total, use the parent row, or sum only haschild = false rows across all pages. " +
    "Amounts of a parent code are calculated by this tool as the sum of all its detail codes (detailCodeCount), not the figures typed on the parent in Maximo, which are unreliable. " +
    "If a parent has notIncluded, tell the user which codes and amounts are left out of its total because they are not linked to it in Maximo. " +
    "Example questions: 'What is the budget approval amount for BD1-O3203-2026-01?', " +
    "'How much budget is remaining for BD1-O3203-2026-01?', 'What is budget code BD1-O3203-2026-01 for?'. " +
    "Pagination: The response includes responseInfo with totalCount, totalPages, and pagenum. " +
    "To fetch another page, call again with the same filters and set pageno to the desired page number.",
  inputSchema: GetBudgetCodeInputSchema,
  errorLabel: "Error fetching budget codes",
  run: (args) => maximoClient.getBudgetCodes(args),
});
