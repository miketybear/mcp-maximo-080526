import { maximoClient } from "../maximo-client.js";
import { SummarizePurchaseRequisitionsInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Counts of PRs per group (server-side group-by; statusGroup derived from status). */
export const summarizePurchaseRequisitions = defineTool({
  name: "summarize_purchase_requisitions",
  description:
    "Count Maximo Purchase Requisitions (MSR / SOR / COR) grouped by status, statusGroup (pendingApproval / returned / approved / transferred / closed), " +
    "prType, requestedBy, techPic, purchaseAgent or orgLocation (ON-SHORE / OFF-SHORE), computed by Maximo in one request. " +
    "Accepts the same filters as search_purchase_requisitions (statusGroup, openOnly, overdue, prType, requester, buyer, budgetcode, issue date range...). " +
    "Use for 'how many PRs are waiting for approval', 'PR backlog per buyer', 'open PRs per PIC', 'MSR vs SOR this year', 'how many PRs are overdue'. " +
    "Examples: groupBy ['statusGroup'] + openOnly → open PRs per stage; groupBy ['purchaseAgent'] + statusGroup='approved' → approved PRs waiting per buyer; " +
    "groupBy ['status'] + statusGroup='pendingApproval' → who the PRs are waiting for. " +
    "Response: { groupBy, totalCount, groupCount, groups[{<keys>, count}] } sorted by count; \"(blank)\" = no value; status groups carry statusDescription — show it instead of the code. " +
    "Counts only (PRs are in mixed currencies). Then call search_purchase_requisitions with the matching filter to list a group.",
  inputSchema: SummarizePurchaseRequisitionsInputSchema,
  errorLabel: "Error summarizing purchase requisitions",
  run: (args) => maximoClient.summarizePurchaseRequisitions(args),
});
