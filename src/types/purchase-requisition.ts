import { z } from "zod";
import { PR_STATUS, PR_STATUS_GROUP_KEYS, PR_TYPE } from "../constants.js";

// ─────────────────────────────────────────────────
// Notes on BIENDONG Purchase Requisitions (MXAPIPR)
// ─────────────────────────────────────────────────
// Key prnum (e.g. H13109126, P13105031); users usually quote the form number
// formno (MSR-26-12-007). Type in custom field pr3 (MSR / SOR / COR).
// Technical PIC = offtechpic. Each prline links to the PO it became
// (ponum / polinenum) and to a work order (wonum2). PO → PR can only be
// queried from this side (mxpodetails cannot filter on poline.prnum).
// Workflow memos ("PO: H13111266 …", "Returned: missing quotation") live in
// WFTRANSACTION (rel.wftransaction); PRSTATUS.memo is always empty here.

const dateField = (what: string) => z.string().optional().describe(`${what} (ISO date, e.g. 2026-01-01)`);

/** Filters shared by search_purchase_requisitions and summarize_purchase_requisitions. */
const PrFilterShape = {
  formno: z.string().optional().describe("Form number, partial match, e.g. 'MSR-26-12-007', 'MSR-26-12' (all MSRs of Dec 2026), 'SOR-26'."),
  description: z.string().optional().describe("Keyword in the PR description (partial match), e.g. 'voucher', 'pump seal'."),
  status: z.array(z.enum(PR_STATUS)).optional().describe(
    "Exact PR statuses. Prefer statusGroup unless the user names a workflow step. Pending: WAPPR (waiting on approval), WPTLRV (team leader), " +
    "WMTNSRV (maintenance superintendent), WOSPRLM (line manager), WOFPRSPV / WOFPRMC / WOFPROIM (offshore supervisor / material controller / OIM), " +
    "WAPPRCA (chief accountant), WAPPRTGD (technical GD), WAPPRGD (General Director), WAPPRDGD (Deputy GD), WPRPVN (PVN), WPRPAC (PAC). " +
    "Returned for editing: RTN* (RTNSPV, RTNMC, RTNOIM, RTNPRLM, RTNPRLDM, RTNPRCA, RTNPRTGD, RTNPRGD, RTNPRDGD, RTNPVN, RTNPAC, RTNCC). " +
    "Approved: PRAPPRLGM (by line manager), OFPRAPPR (offshore MSR approved), PVNAPPR, PACAPPR, PRAPPRGD (by GD), APPR, WPURCHASE (approved, waiting for purchase). " +
    "TBPROCEED = handled on another PR / PO (see lastMemo). CLOSE = closed. Cancelled (CAN) PRs are never returned.",
  ),
  statusGroup: z.enum(PR_STATUS_GROUP_KEYS).optional().describe(
    "Workflow stage: pendingApproval (waiting for someone to approve), returned (sent back for editing), " +
    "approved (approved, buyer to purchase / PO being made), transferred (TBPROCEED — handled on another PR/PO), closed.",
  ),
  openOnly: z.boolean().optional().describe("true → only PRs still in progress (pendingApproval + returned + approved), i.e. not CLOSE / TBPROCEED."),
  overdue: z.boolean().optional().describe("true → open PRs whose required date (requireddate) has already passed. Implies openOnly."),
  prType: z.enum(PR_TYPE).optional().describe("PR type: MSR = Material Service Request, SOR = Small Order Request, COR = Call Out Request."),
  requestedBy: z.string().optional().describe("Requester, exact Maximo user/person code, e.g. 'ADMCOST', 'CHANLD'."),
  techPic: z.string().optional().describe("Technical PIC of the PR (offtechpic), exact code, e.g. 'ADMCOST'."),
  purchaseAgent: z.string().optional().describe("Buyer / purchasing agent, exact user code, e.g. 'LIENBY'."),
  orgLocation: z.enum(["ON-SHORE", "OFF-SHORE"]).optional().describe("Requesting side: ON-SHORE (office) or OFF-SHORE (platform)."),
  budgetcode: z.string().optional().describe("Budget code of the PR lines, partial match, e.g. 'BD1-G1802-2026' or 'G1802'."),
  wonum: z.string().optional().describe("Work order number the PR lines were raised for (prline.wonum2), exact, e.g. 'P13466421'. Use for 'PRs / materials for WO X'."),
  ponum: z.string().optional().describe("PO number, exact: finds the PR(s) the PO was created from (prline.ponum). Use for 'which MSR did PO H13111595 come from'."),
  itemnum: z.string().optional().describe("Item number on a PR line, exact, e.g. '30302'."),
  issuedAfter: dateField("Only PRs issued (issuedate) on/after this date"),
  issuedBefore: dateField("Only PRs issued before this date"),
} as const;

export const SearchPurchaseRequisitionsInputSchema = {
  ...PrFilterShape,
  limit: z.number().int().min(1).max(50).default(10).describe("Maximum number of PRs to return per page (1–50)."),
  pageno: z.number().int().min(1).optional().describe("Page number (1-based). Use responseInfo.totalPages from a previous response to know the upper bound."),
} as const;
export type SearchPurchaseRequisitionsInput = z.infer<z.ZodObject<typeof SearchPurchaseRequisitionsInputSchema>>;
export type PrFilter = Omit<SearchPurchaseRequisitionsInput, "limit" | "pageno">;

export const GetPurchaseRequisitionInputSchema = {
  id: z.string().describe("PR number (prnum, e.g. 'H13109126') or its form number (formno, e.g. 'MSR-26-12-007')."),
} as const;
export type GetPurchaseRequisitionInput = z.infer<z.ZodObject<typeof GetPurchaseRequisitionInputSchema>>;

export const TraceProcurementChainInputSchema = {
  prnum: z.string().optional().describe("Start from a PR number (e.g. 'H13109126') or form number (e.g. 'MSR-26-12-007')."),
  ponum: z.string().optional().describe("Start from a PO number (e.g. 'H13111595'): finds the PR(s) it came from."),
  wonum: z.string().optional().describe("Start from a work order number (e.g. 'P13466421'): finds the PRs raised for it."),
} as const;
export type TraceProcurementChainInput = z.infer<z.ZodObject<typeof TraceProcurementChainInputSchema>>;

export const PR_GROUP_KEYS = ["status", "statusGroup", "prType", "requestedBy", "techPic", "purchaseAgent", "orgLocation"] as const;
export type PrGroupKey = (typeof PR_GROUP_KEYS)[number];

export const SummarizePurchaseRequisitionsInputSchema = {
  groupBy: z.array(z.enum(PR_GROUP_KEYS)).min(1).max(3).describe(
    "Columns to count by, e.g. ['statusGroup'] → how many PRs per stage; ['purchaseAgent'] + statusGroup='approved' → buyer backlog; " +
    "['techPic','statusGroup'] + openOnly → open PRs per PIC and stage; ['prType'] → MSR / SOR / COR split.",
  ),
  ...PrFilterShape,
} as const;
export type SummarizePurchaseRequisitionsInput = z.infer<z.ZodObject<typeof SummarizePurchaseRequisitionsInputSchema>>;
