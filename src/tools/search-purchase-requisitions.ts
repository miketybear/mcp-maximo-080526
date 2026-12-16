import { maximoClient } from "../maximo-client.js";
import { SearchPurchaseRequisitionsInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Find Purchase Requisitions (MSR / SOR / COR); CAN always excluded, TBPROCEED kept with its last memo. */
export const searchPurchaseRequisitions = defineTool({
  name: "search_purchase_requisitions",
  description:
    "Search Maximo Purchase Requisitions (PRs: MSR = Material Service Request, SOR = Small Order Request, COR = Call Out Request) — " +
    "the purchase requests raised before a PO. Users usually quote the form number (formno, e.g. 'MSR-26-12-007'); the Maximo key is prnum (e.g. H13109126). " +
    "Use for 'my PRs', 'MSRs this month', 'PRs waiting for GD approval', 'PRs returned for editing', 'approved PRs waiting for purchase by buyer LIENBY', " +
    "'overdue PRs', 'PRs for work order P13466421', 'which MSR did PO H13111595 come from' (filter ponum), 'PRs on budget code BD1-G1802-2026'. " +
    "For counts / breakdowns use summarize_purchase_requisitions; for one PR's lines, POs, WOs and approval history use get_purchase_requisition; " +
    "to follow a request through to PO and receipt use trace_procurement_chain. " +
    "Each result has prnum, formno, description, prType, status + statusDescription, statusGroup (pendingApproval / returned / approved / transferred / closed), " +
    "requestedBy, techPic, purchaseAgent, issueDate, requiredDate, daysInStatus, overdue (open and past requiredDate), totalCost + currency, totalCostUsd, " +
    "poNumbers / woNumbers (POs created from / WOs linked to its lines) and lastMemo (latest workflow memo: who wrote what, when). " +
    "Status TBPROCEED means the request was handled on another PR / PO: always show its lastMemo and memoReferences (the PR / PO / form numbers quoted in it) so the user knows where to follow up. " +
    "When showing a status write its statusDescription, not only the code. Cancelled (CAN) PRs are never returned. " +
    "Pagination: responseInfo has totalCount, totalPages and pagenum; call again with the same filters and pageno for another page.",
  inputSchema: SearchPurchaseRequisitionsInputSchema,
  errorLabel: "Error searching purchase requisitions",
  run: (args) => maximoClient.searchPurchaseRequisitions(args),
});
