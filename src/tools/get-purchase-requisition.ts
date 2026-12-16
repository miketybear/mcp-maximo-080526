import { maximoClient } from "../maximo-client.js";
import { GetPurchaseRequisitionInputSchema } from "../types/index.js";
import { CRITICAL_HINT } from "./critical-hint.js";
import { defineTool } from "./define-tool.js";

/** One PR in full: lines, the POs / WOs they link to, status history and workflow memos. */
export const getPurchaseRequisition = defineTool({
  name: "get_purchase_requisition",
  description:
    "Fetch one Maximo Purchase Requisition (MSR / SOR / COR) by prnum (e.g. 'H13109126') or form number (e.g. 'MSR-26-12-007'). " +
    "Returns the header (status + statusDescription + statusGroup, requester, techPic, buyer, dates, totalCost, totalCostUsd, overdue, daysInStatus), " +
    "longDescription, every line (item, qty, unit cost, line cost, budgetcode, required delivery date, wonum = work order the line is for, ponum / polinenum = PO it became), " +
    "purchaseOrders (status, vendor, totals, receipt progress: not / partially / fully received), workOrders, " +
    "statusHistory (oldest first: status, date, by) and workflowMemos (newest first: date, by, memo). " +
    "lastMemo is the latest memo; for status TBPROCEED (handled on another PR / PO) it says where — show it with memoReferences and offer trace_procurement_chain. " +
    "Lines without ponum have no PO yet. If several PRs share a form number the response lists them in `matches`; call again with one prnum. " +
    CRITICAL_HINT,
  inputSchema: GetPurchaseRequisitionInputSchema,
  errorLabel: ({ id }) => `Error fetching purchase requisition ${id}`,
  run: (args) => maximoClient.getPurchaseRequisition(args),
});
