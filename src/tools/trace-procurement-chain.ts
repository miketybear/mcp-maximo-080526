import { maximoClient } from "../maximo-client.js";
import { TraceProcurementChainInputSchema } from "../types/index.js";
import { CRITICAL_HINT } from "./critical-hint.js";
import { defineTool } from "./define-tool.js";

/** PR → PO → receipt, from a PR, a PO or a WO; follows TBPROCEED memos one hop. */
export const traceProcurementChain = defineTool({
  name: "trace_procurement_chain",
  description:
    "Follow a purchase request end to end: PR (MSR / SOR / COR) → PO → goods received. Give exactly one of prnum (PR number or form number, e.g. 'MSR-26-11-006'), " +
    "ponum (finds the PR(s) the PO came from) or wonum (finds the PRs raised for a work order). " +
    "Use for 'has MSR-26-12-007 become a PO yet?', 'which request did PO H13111595 come from?', 'were the materials for WO P13466421 ordered / received?', " +
    "'PR P13105310 was transferred — where did it go?'. " +
    "PRs in status TBPROCEED (handled on another PR / PO) are followed one hop to the PR / PO numbers quoted in their last memo (followedFrom says which). " +
    "Response: summary (requisitions, transferred, linesWithoutPo, purchaseOrders, fullyReceivedPOs), requisitions[] (PR summary + lastMemo + lines with ponum, poStatus, receivedqty), " +
    "purchaseOrders[] (status, vendor, totals, receipt: not / partially / fully received, receivedLines 'n/m'), workOrders[] and notFound (quoted numbers that are not a PO or PR). " +
    "Present it as a chain per PR; call out lines without a PO and POs not fully received. " +
    CRITICAL_HINT,
  inputSchema: TraceProcurementChainInputSchema,
  errorLabel: "Error tracing procurement chain",
  run: (args) => maximoClient.traceProcurementChain(args),
});
