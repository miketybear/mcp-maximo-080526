import type { z } from "zod";
import { config } from "./config.js";
import { ACT_OPEN_STATUS, ACT_STATUS_LABEL, INV_STATUS_LABEL, PR_OPEN_STATUS, PR_STATUS_GROUPS, PR_STATUS_LABEL, PR_TYPE_LABEL } from "./constants.js";
import type { PrStatusGroup } from "./constants.js";
import { extractProcurementRefs } from "./worklog-refs.js";
import type {
  SearchWorkOrdersInput, WorkOrderCollection, MultiAssetRow, TagScope, WorkOrder,
  SearchPurchaseOrdersInput, SearchPurchaseOrdersByBudgetInput, PurchaseOrderCollection, PurchaseOrder,
  SearchVendorInput, VendorCollection, SearchPersonInput,
  GetBudgetCodeInput, BudgetCode, BudgetCodeCollection,
  ExchangeRateLookupResult,
  SearchLocationsInput, GetLocationChildrenInput, GetLocationAncestorsInput, ListLocationSystemsInput,
  LocHierarchyRow, LocHierarchyCollection, LocationNode, LocationAttrs,
  ActionFilter, SearchActionTrackingInput, SummarizeActionTrackingInput, GetActionTrackingInput,
  ListActionsByInvestigationInput, SearchInvestigationsInput, GetInvestigationInput, MaximoRow, RelatedRecord,
  GetBlanketContractInput, Contract, GetSparePartsByTagInput,
  PrFilter, SearchPurchaseRequisitionsInput, GetPurchaseRequisitionInput, TraceProcurementChainInput, SummarizePurchaseRequisitionsInput,
} from "./types/index.js";
import {
  WorkOrderCollectionSchema,
  PurchaseOrderCollectionSchema,
  VendorCollectionSchema,
  BudgetCodeCollectionSchema,
  ExchangeRateCollectionSchema,
  LocHierarchyCollectionSchema,
  LocSystemCollectionSchema,
  OperLocCollectionSchema,
  RowCollectionSchema,
  ContractCollectionSchema,
  AssetSpareCollectionSchema,
} from "./types/index.js";

// ─────────────────────────────────────────────────
// OSLC query helpers
// ─────────────────────────────────────────────────

/**
 * Quote a user-supplied value for use inside an `oslc.where` clause.
 * Double quotes are stripped so a value can never close the literal and
 * inject extra conditions (none of the Maximo codes we query contain them).
 */
const q = (value: string | number) => `"${String(value).replace(/"/g, "")}"`;
/** Quoted CONTAINS (LIKE) pattern: `"%value%"`. */
const like = (value: string) => q(`%${value}%`);

interface OslcQuery {
  /** Conditions joined with " and "; falsy entries are skipped. */
  where?: (string | false | undefined)[];
  select: string;
  orderBy?: string;
  limit?: number;
  pageno?: number;
  /** Full-text search (`oslc.searchTerms`) over `searchAttributes`. */
  search?: { terms: string; attributes: string };
}

/** Shared list of selected work order attributes for OSLC queries. */
const WO_SELECT_FIELDS = "wonum,parent,description,status,woclass,location,bdpocdiscipline,worktype,plusgsafetycrit,plusgcomcrit,funcfailure";
/** Extended select list (used by getWorkOrder). */
const WO_SELECT_FIELDS_DETAIL = `${WO_SELECT_FIELDS},reportdate,assetnum,schedstart,schedfinish,actstart,actfinish,estdur,wopriority,siteid,description_longdescription`;

/** mxapilocation root is LOCHIERARCHY; tag attributes live in the nested LOCATIONS record. */
const LOC_ATTR_FIELDS = "description,status,bdpocloctype,bdpoclocfunction,bdpoclocgroup,plusgpandidnumber,plusgsafetycrit,plusgcomcrit";
const LOC_SELECT_FIELDS = `location,parent,systemid,children,locations{${LOC_ATTR_FIELDS}}`;
/** Exact match, or `"(blank)"` (as returned by groupBy) → attribute is null (OSLC `!="*"`). */
const eqOrBlank = (col: string, value: string) => (value === "(blank)" ? `${col}!="*"` : `${col}=${q(value)}`);

/** groupBy option → LOCATIONS column. */
const LOC_GROUP_COLUMNS = {
  locType: "bdpocloctype",
  locFunction: "bdpoclocfunction",
  sceGroup: "bdpoclocgroup",
  status: "status",
  sce: "plusgsafetycrit",
  pce: "plusgcomcrit",
} as const;

/** Legend returned with every rendered tree. */
const TREE_LEGEND = "🔴 SCE <group> = Safety Critical Element · 🟡 PCE = Production Critical Element · ▸ = has more children (call get_location_children on it)";
/** Safety cap for get_location_ancestors (one Maximo request per level). */
const LOC_MAX_ANCESTOR_LEVELS = 12;

/** Tag attributes shared by every location node (LOCATIONS record). */
function locAttributes(loc: LocationAttrs) {
  return {
    description: loc.description ?? undefined,
    status: loc.status ?? undefined,
    locType: loc.bdpocloctype ?? undefined,
    locFunction: loc.bdpoclocfunction ?? undefined,
    pidNumber: loc.plusgpandidnumber ?? undefined,
    sce: loc.plusgsafetycrit ?? false,
    sceGroup: loc.bdpoclocgroup ?? undefined,
    sceGroupDescription: loc.bdpoclocgroup_description ?? undefined,
    pce: loc.plusgcomcrit ?? false,
    critical: criticalLabel(loc),
  };
}

/**
 * Colour markers for critical tags. Chat clients (Claude, ChatGPT, Copilot) render Markdown
 * without text colour — HTML/LaTeX colour is stripped or shown raw — so colour is carried by
 * emoji, which keep the same colour and contrast on light and dark themes.
 */
const SCE_MARK = "🔴"; // red    = Safety Critical Element
const PCE_MARK = "🟡"; // yellow = Production Critical Element

/**
 * Highlight label for SCE / PCE tags, e.g. "🔴 SCE (BD-SD001 Emergency Shutdown System) · 🟡 PCE".
 * Undefined for non-critical tags so the LLM can spot critical ones at a glance.
 */
function criticalLabel(loc: LocationAttrs): string | undefined {
  const parts: string[] = [];
  if (loc.plusgsafetycrit) {
    const group = [loc.bdpoclocgroup, loc.bdpoclocgroup_description].filter(Boolean).join(" ");
    parts.push(`${SCE_MARK} SCE${group ? ` (${group})` : ""}`);
  }
  if (loc.plusgcomcrit) parts.push(`${PCE_MARK} PCE`);
  return parts.length ? parts.join(" · ") : undefined;
}

/** Short marker at the end of a tree line: "🔴 SCE BD-SD001 🟡 PCE". */
function treeMarker(n: LocationNode): string {
  return [
    n.sce && `${SCE_MARK} SCE${n.sceGroup ? ` ${n.sceGroup}` : ""}`,
    n.pce && `${PCE_MARK} PCE`,
  ].filter(Boolean).join(" ");
}

function treeLine(n: LocationNode): string {
  const marker = treeMarker(n);
  const status = n.status && n.status !== "OPERATING" ? ` (${n.status})` : "";
  return [n.location, n.description && `— ${n.description}`, marker && ` ${marker}`]
    .filter(Boolean).join(" ").replace(/  +/g, " ") + status;
}

/** Render a location tree as box-drawing text (├── / └──) for direct display. */
function renderTree(root: LocationNode): string {
  const lines = [treeLine(root)];
  const walk = (node: LocationNode, prefix: string) => {
    const kids = node.children ?? [];
    kids.forEach((c, i) => {
      const last = i === kids.length - 1;
      const more = c.hasChildren && !c.children ? " ▸" : "";
      lines.push(`${prefix}${last ? "└── " : "├── "}${treeLine(c)}${more}`);
      walk(c, prefix + (last ? "    " : "│   "));
    });
    if (node.childrenTruncated) lines.push(`${prefix}└── … (more children not shown)`);
  };
  walk(root, "");
  return lines.join("\n");
}

/** Flatten a LOCHIERARCHY row into the node shape returned by location tools. */
function toLocationNode(row: LocHierarchyRow): LocationNode {
  return {
    location: row.location,
    parent: row.parent,
    systemid: row.systemid,
    ...locAttributes(row.locations?.[0] ?? {}),
    hasChildren: row.children,
  };
}

/** Keep only the paging counters (drop long hrefs) for location tool responses. */
function pagingInfo(info?: { totalCount?: number; totalPages?: number; pagenum?: number }) {
  return { totalCount: info?.totalCount, totalPages: info?.totalPages, pagenum: info?.pagenum };
}

/** Purchase order statuses considered "approved" when picking the latest revision. */
const PO_APPROVED_STATUSES = ["APPR", "INPRG", "CLOSE"];

/** Keep one record per PONUM: the latest approved revision, else the latest revision. */
function filterLatestApprovedRevisions(pos: PurchaseOrder[]): PurchaseOrder[] {
  const groups = new Map<string, PurchaseOrder[]>();
  for (const po of pos) {
    if (!po.ponum) continue;
    const list = groups.get(po.ponum) ?? [];
    list.push(po);
    groups.set(po.ponum, list);
  }

  return [...groups.values()].map((revisions) => {
    revisions.sort((a, b) => (b.revisionnum ?? 0) - (a.revisionnum ?? 0));
    return revisions.find((r) => r.status && PO_APPROVED_STATUSES.includes(r.status)) ?? revisions[0];
  });
}

/** Contract statuses that make a revision the one in force (PNDREV = in force while a new revision is drafted). */
const CONTRACT_EFFECTIVE_STATUSES = ["APPR", "PNDREV", "SUSPND", "CLOSE"];
const CONTRACT_SELECT =
  "contractid,contractnum,revisionnum,description,status,contracttype,vendor,formno,purchaseagent,techpic," +
  "currencycode,maxvol,totalcost,canexceedvolume,startdate,enddate";
const CONTRACT_RELEASE_PAGE_SIZE = 500;
const CONTRACT_RELEASE_MAX_PAGES = 4;

// ─────────────────────────────────────────────────
// Action Tracking (REP_PLUSGACT) / Investigation (REP_PLUSGINV) helpers
// ─────────────────────────────────────────────────

const ACT_OS = "rep_plusgact";
const INV_OS = "rep_plusginv";
const RELATED_SELECT = "rel.relatedrecord{relatedreckey,relatedrecclass,relatetype,relatedrecwonum}";

const ACT_LIST_FIELDS =
  "wonum,hse_acttrack_num,description,status,hse_act_pic,hse_act_tl,hse_act_deadline,targcompdate," +
  "location,bdpocdiscipline,hse_plusgincidentgroup,hse_plusginctype,origrecordid,reportdate,actfinish";
const ACT_DETAIL_FIELDS =
  `${ACT_LIST_FIELDS},plusgactionsumm,hse_further_act,hse_root_causes,hse_sub_cause,hse_related_rc,assetnum,failurecode,` +
  "reportedby,plusgsafmtgenteredbyname,statusdate,actstart,plusgactiontype,plusgactionprior,actcategory,plusgagreedby,reviewer," +
  `description_longdescription,${RELATED_SELECT}`;

const INV_LIST_FIELDS =
  "ticketid,hse_reportnumber,description,status,location,bdpocdiscipline,plusgincidentgroup,plusginctype," +
  "plusginvestlead,hse_facility,hse_psd_type,failurecode,reportdate,affecteddate";
const INV_DETAIL_FIELDS =
  `${INV_LIST_FIELDS},hse_rca_rcfa_num,hse_tech_reportnum,assetnum,reportedby,statusdate,hse_inv_startdate,hse_not_comp_date,` +
  "hse_conseq_event,hse_finding,hse_leftasfound,hse_rca_conduct,hse_rca_recommend,plusgfailmechrem,plusgfailsubdivrem," +
  "problemcode,fr1code,fr2code,plusgdetectionmethod,plusgbarrierfail,plusghardfailmode,hse_rca_repeat_fair_type," +
  "hse_duration_shutdown,hse_production_loss,hse_productionimpactcost,hse_lesson_creator,hse_lesson_date," +
  `plusgmicode,plusgitemnum,description_longdescription,${RELATED_SELECT}`;

/** groupBy option → REP_PLUSGACT column. */
const ACT_GROUP_COLUMNS = {
  status: "status",
  pic: "hse_act_pic",
  teamLead: "hse_act_tl",
  discipline: "bdpocdiscipline",
  incidentGroup: "hse_plusgincidentgroup",
  severity: "hse_plusginctype",
  location: "location",
  subCause: "hse_sub_cause",
} as const;

/** groupBy option → REP_PLUSGINV column. */
const INV_GROUP_COLUMNS = {
  status: "status",
  discipline: "bdpocdiscipline",
  incidentGroup: "plusgincidentgroup",
  severity: "plusginctype",
  investLead: "plusginvestlead",
  facility: "hse_facility",
  location: "location",
  failureCode: "failurecode",
  problemCode: "problemcode",
} as const;

/** Maximo server time zone (Vietnam). */
const MAXIMO_TZ = "+07:00";

/** Normalise a user date ("2025-01-01" or full ISO) into an OSLC datetime literal. */
function oslcDate(value: string): string {
  const v = value.trim();
  return q(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00${MAXIMO_TZ}` : v);
}

/** Current time (or now + days) as an OSLC datetime literal in Maximo's time zone. */
function oslcNow(addDays = 0): string {
  const t = new Date(Date.now() + addDays * 86_400_000 + 7 * 3_600_000); // shift to +07:00 wall clock
  return q(`${t.toISOString().slice(0, 19)}${MAXIMO_TZ}`);
}

/**
 * Report numbers embed the ticket/wo key as the last segment:
 * ACT-2026-09-09-H14323957, INV-2023-03-21-H131006, RCA-..., TR-... → the key.
 */
function recordKey(id: string): string {
  const v = id.trim().toUpperCase();
  return v.includes("-") ? v.slice(v.lastIndexOf("-") + 1) : v;
}

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

/** Maximo rich text (work log long descriptions) → plain text: block tags become line breaks. */
function htmlToText(html?: string): string | undefined {
  if (!html) return undefined;
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(br|\/div|\/p|\/li|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/[ \t ]+/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  return text || undefined;
}

/** Columns searched by the free-text `query` (OSLC where has no OR, so oslc.searchTerms is used). */
const ACT_SEARCH_ATTRS = "description,plusgactionsumm,hse_further_act,hse_root_causes";
const INV_SEARCH_ATTRS = "description,hse_finding,hse_conseq_event";

const searchOf = (terms: string | undefined, attributes: string) => (terms ? { terms, attributes } : undefined);

function actionDeadline(row: MaximoRow): string | undefined {
  return str(row.hse_act_deadline) ?? str(row.targcompdate);
}

function isOpenAction(status: unknown): boolean {
  return (ACT_OPEN_STATUS as readonly string[]).includes(String(status));
}

/** Investigation the action came from: ORIGINATOR related record, else origrecordid. */
function originatingInvestigation(row: MaximoRow): string | undefined {
  const rel = row.relatedrecord?.find((r) => r.relatedrecclass === "INVESTIGATION" && r.relatetype === "ORIGINATOR");
  return rel?.relatedreckey ?? str(row.origrecordid);
}

/** Flatten a REP_PLUSGACT row into the shape returned by action tools. */
function toAction(row: MaximoRow, detail = false) {
  const deadline = actionDeadline(row);
  const open = isOpenAction(row.status);
  const base = {
    wonum: row.wonum,
    actionNumber: row.hse_acttrack_num,
    description: row.description,
    status: row.status,
    statusDescription: ACT_STATUS_LABEL[String(row.status)] ?? row.status_description,
    pic: row.hse_act_pic,
    teamLead: row.hse_act_tl,
    deadline,
    overdue: open && deadline !== undefined && new Date(deadline).getTime() < Date.now() ? true : undefined,
    location: row.location,
    discipline: row.bdpocdiscipline,
    incidentGroup: row.hse_plusgincidentgroup,
    severity: row.hse_plusginctype,
    investigationId: originatingInvestigation(row),
    reportDate: row.reportdate,
    completedDate: row.actfinish,
  };
  if (!detail) return base;
  return {
    ...base,
    actionSummary: row.plusgactionsumm,
    furtherAction: row.hse_further_act,
    rootCause: row.hse_root_causes,
    subCause: row.hse_sub_cause,
    relatedRootCauseId: row.hse_related_rc,
    assetnum: row.assetnum,
    failureCode: row.failurecode,
    reportedBy: row.reportedby,
    enteredByName: row.plusgsafmtgenteredbyname,
    statusDate: row.statusdate,
    startDate: row.actstart,
    actionType: row.plusgactiontype,
    priority: row.plusgactionprior_description ?? row.plusgactionprior,
    category: row.actcategory,
    agreedBy: row.plusgagreedby,
    reviewer: row.reviewer,
    longDescription: row.description_longdescription,
  };
}

/** Flatten a REP_PLUSGINV row into the shape returned by investigation tools. */
function toInvestigation(row: MaximoRow, detail = false) {
  const base = {
    ticketid: row.ticketid,
    reportNumber: row.hse_reportnumber,
    description: row.description,
    status: row.status,
    statusDescription: INV_STATUS_LABEL[String(row.status)] ?? row.status_description,
    location: row.location,
    discipline: row.bdpocdiscipline,
    incidentGroup: row.plusgincidentgroup,
    severity: row.plusginctype,
    investigationLead: row.plusginvestlead,
    facility: row.hse_facility,
    shutdownType: row.hse_psd_type,
    failureCode: row.failurecode,
    reportDate: row.reportdate,
    eventDate: row.affecteddate,
  };
  if (!detail) return base;
  return {
    ...base,
    rcaNumber: row.hse_rca_rcfa_num,
    technicalReportNumber: row.hse_tech_reportnum,
    assetnum: row.assetnum,
    reportedBy: row.reportedby,
    statusDate: row.statusdate,
    investigationStart: row.hse_inv_startdate,
    consequence: row.hse_conseq_event,
    finding: row.hse_finding,
    leftAsFound: row.hse_leftasfound,
    rcaConducted: row.hse_rca_conduct,
    rcaRecommendation: row.hse_rca_recommend,
    failureMechanism: row.plusgfailmechrem,
    failureSubdivision: row.plusgfailsubdivrem,
    problemCode: row.problemcode,
    causeCode: row.fr1code,
    remedyCode: row.fr2code,
    detectionMethod: row.plusgdetectionmethod_description ?? row.plusgdetectionmethod,
    barrierFailed: row.plusgbarrierfail_description ?? row.plusgbarrierfail,
    hardwareFailureMode: row.plusghardfailmode_description ?? row.plusghardfailmode,
    repeatFailureType: row.hse_rca_repeat_fair_type,
    shutdownDuration: row.hse_duration_shutdown,
    productionLoss: row.hse_production_loss,
    productionImpactCostUsd: row.hse_productionimpactcost,
    failedItem: row.plusgitemnum,
    failedItemInfo: row.plusgmicode,
    lessonLearnedBy: row.hse_lesson_creator,
    lessonLearnedDate: row.hse_lesson_date,
    longDescription: row.description_longdescription,
  };
}

/** Build the REP_PLUSGACT where clause shared by search and summarize. */
function actionWhere(f: ActionFilter): (string | false | undefined)[] {
  const open = f.openOnly || f.overdue || f.dueWithinDays !== undefined;
  const statuses = f.status ?? (open ? [...ACT_OPEN_STATUS] : undefined);
  const inv = f.investigationId && recordKey(f.investigationId);
  return [
    `status!="CAN"`,
    statuses && `status in [${statuses.map(q).join(",")}]`,
    f.pic && `hse_act_pic=${q(f.pic.toUpperCase())}`,
    f.teamLead && `hse_act_tl=${q(f.teamLead.toUpperCase())}`,
    f.discipline && `bdpocdiscipline=${q(f.discipline)}`,
    f.incidentGroup && `hse_plusgincidentgroup=${q(f.incidentGroup)}`,
    f.severity && `hse_plusginctype=${q(f.severity)}`,
    f.location && `location=${like(f.location)}`,
    inv && `relatedrecord.relatedreckey=${q(inv)}`,
    f.relatedWonum && `relatedrecord.relatedreckey=${q(f.relatedWonum.toUpperCase())}`,
    f.reportedAfter && `reportdate>=${oslcDate(f.reportedAfter)}`,
    f.reportedBefore && `reportdate<${oslcDate(f.reportedBefore)}`,
    f.overdue && `hse_act_deadline<${oslcNow()}`,
    f.dueWithinDays !== undefined && `hse_act_deadline>=${oslcNow()} and hse_act_deadline<=${oslcNow(f.dueWithinDays)}`,
  ];
}

function investigationWhere(f: SearchInvestigationsInput): (string | false | undefined)[] {
  return [
    `status!="CANCELED"`,
    !f.status && f.openOnly && `status!="CLOSED"`,
    f.status && `status in [${f.status.map(q).join(",")}]`,
    f.location && `location=${like(f.location)}`,
    f.discipline && `bdpocdiscipline=${q(f.discipline)}`,
    f.incidentGroup && `plusgincidentgroup=${q(f.incidentGroup)}`,
    f.severity && `plusginctype=${q(f.severity)}`,
    f.investLead && `plusginvestlead=${q(f.investLead.toUpperCase())}`,
    f.facility && `hse_facility=${q(f.facility)}`,
    f.shutdownType && `hse_psd_type=${q(f.shutdownType)}`,
    f.reportedAfter && `reportdate>=${oslcDate(f.reportedAfter)}`,
    f.reportedBefore && `reportdate<${oslcDate(f.reportedBefore)}`,
  ];
}

// ─────────────────────────────────────────────────
// Purchase Requisition (MXAPIPR) helpers
// ─────────────────────────────────────────────────

const PR_OS = "mxapipr";
/** Workflow memos live in WFTRANSACTION (PRSTATUS.memo is empty at BDPOC). */
const PR_WF_SELECT = "rel.wftransaction{transdate,personid,memo}";
const PR_HEADER_FIELDS =
  "prnum,formno,description,status,pr3,requestedby,offtechpic,purchaseagent,orglocation,siteid," +
  "issuedate,requireddate,statusdate,currencycode,totalcost,exchangerate";
const PR_LIST_FIELDS = `${PR_HEADER_FIELDS},prline{ponum,wonum2},${PR_WF_SELECT}`;
const PR_LINE_FIELDS =
  "prlinenum,itemnum,description,linetype,orderqty,orderunit,unitcost,linecost,budgetcode,reqdeliverydate,wonum2,ponum,polinenum,storeloc,vendor";
const PR_DETAIL_FIELDS =
  `${PR_HEADER_FIELDS},shipto,priority,changedate,changeby,description_longdescription,prline{${PR_LINE_FIELDS}},` +
  `rel.prstatus{status,changedate,changeby},rel.wftransaction{transtype,transdate,personid,memo}`;
const PR_TRACE_FIELDS = `${PR_HEADER_FIELDS},prline{prlinenum,itemnum,description,orderqty,orderunit,linecost,wonum2,ponum,polinenum},${PR_WF_SELECT}`;
const PR_PO_SELECT =
  "ponum,revisionnum,description,status,vendor,companies{name},formno,potype,purchaseagent,orderdate,vendeliverydate," +
  "currencycode,totalcost,totalbasecost,contractrefnum,poline{polinenum,itemnum,orderqty,receivedqty,linecost,receivedtotalcost}";

/** groupBy option → MXAPIPR column (statusGroup is derived from status). */
const PR_GROUP_COLUMNS = {
  status: "status",
  prType: "pr3",
  requestedBy: "requestedby",
  techPic: "offtechpic",
  purchaseAgent: "purchaseagent",
  orgLocation: "orglocation",
} as const;

function prStatusGroup(status: unknown): PrStatusGroup | undefined {
  return (Object.keys(PR_STATUS_GROUPS) as PrStatusGroup[])
    .find((g) => (PR_STATUS_GROUPS[g] as readonly string[]).includes(String(status)));
}

const isOpenPr = (status: unknown) => (PR_OPEN_STATUS as readonly string[]).includes(String(status));
const DAY_MS = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (typeof v === "number" ? v : undefined);
const uniq = (values: unknown[]) => [...new Set(values.map(str).filter((v): v is string => !!v))];
const orUndefined = <T>(list: T[]) => (list.length ? list : undefined);

type PrLine = Record<string, unknown>;
const prLines = (row: MaximoRow) => (Array.isArray(row.prline) ? row.prline as PrLine[] : []);

/** Workflow memos, newest first. */
function prMemos(row: MaximoRow) {
  const tx = Array.isArray(row.wftransaction) ? row.wftransaction as Record<string, unknown>[] : [];
  return tx
    .filter((t) => str(t.memo)?.trim())
    .map((t) => ({ date: str(t.transdate), by: str(t.personid), memo: String(t.memo).trim() }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/**
 * Record numbers quoted in a memo, e.g. "PO: H13111266. BD-OPS-2024-045/2026-08-WO38" or
 * "PR: H13109048. MSR-26-11-006 - …": keys (PR / PO / WO numbers share the 1-letter + 8-digit
 * format), PR form numbers and contract form numbers.
 */
function memoReferences(memo?: string) {
  if (!memo) return undefined;
  const keys = uniq(memo.toUpperCase().match(/\b[A-Z]\d{8}\b/g) ?? []);
  const formnos = uniq(memo.toUpperCase().match(/\b(?:MSR|SOR|COR)-\d{2}-\d{2}-\d{3}[A-Z]?\b/g) ?? []);
  const contracts = uniq(memo.toUpperCase().match(/\bBD-[A-Z]+-\d{4}-\d{3}[A-Z]?\b/g) ?? []);
  return keys.length || formnos.length || contracts.length ? { keys, formnos, contracts } : undefined;
}

/** Flatten an MXAPIPR row into the summary shape returned by PR tools. */
function toPr(row: MaximoRow) {
  const status = str(row.status);
  const open = isOpenPr(status);
  const required = str(row.requireddate);
  const statusDate = str(row.statusdate);
  const totalCost = num(row.totalcost);
  const rate = num(row.exchangerate);
  const lastMemo = prMemos(row)[0];
  const lines = prLines(row);
  return {
    prnum: row.prnum,
    formno: row.formno,
    description: row.description,
    prType: row.pr3,
    prTypeDescription: PR_TYPE_LABEL[String(row.pr3)],
    status,
    statusDescription: PR_STATUS_LABEL[String(status)] ?? row.status_description,
    statusGroup: prStatusGroup(status),
    requestedBy: row.requestedby,
    techPic: row.offtechpic,
    purchaseAgent: row.purchaseagent,
    orgLocation: row.orglocation,
    issueDate: row.issuedate,
    requiredDate: required,
    statusDate,
    daysInStatus: open && statusDate ? Math.floor((Date.now() - new Date(statusDate).getTime()) / DAY_MS) : undefined,
    overdue: open && required && new Date(required).getTime() < Date.now() ? true : undefined,
    currency: row.currencycode,
    totalCost,
    totalCostUsd: totalCost !== undefined && rate !== undefined ? round2(totalCost * rate) : undefined,
    poNumbers: orUndefined(uniq(lines.map((l) => l.ponum))),
    woNumbers: orUndefined(uniq(lines.map((l) => l.wonum2))),
    lastMemo,
    memoReferences: status === "TBPROCEED" ? memoReferences(lastMemo?.memo) : undefined,
  };
}

/** Build the MXAPIPR where clause shared by search and summarize. CAN is always excluded. */
function prWhere(f: PrFilter): (string | false | undefined)[] {
  const statuses: readonly string[] | undefined =
    f.status ?? (f.statusGroup ? PR_STATUS_GROUPS[f.statusGroup] : f.openOnly || f.overdue ? PR_OPEN_STATUS : undefined);
  return [
    `status!="CAN"`,
    statuses && `status in [${statuses.map(q).join(",")}]`,
    f.formno && `formno=${like(f.formno.toUpperCase())}`,
    f.description && `description=${like(f.description)}`,
    f.prType && `pr3=${q(f.prType)}`,
    f.requestedBy && `requestedby=${q(f.requestedBy.toUpperCase())}`,
    f.techPic && `offtechpic=${q(f.techPic.toUpperCase())}`,
    f.purchaseAgent && `purchaseagent=${q(f.purchaseAgent.toUpperCase())}`,
    f.orgLocation && `orglocation=${q(f.orgLocation)}`,
    f.budgetcode && `prline.budgetcode=${like(f.budgetcode.toUpperCase())}`,
    f.wonum && `prline.wonum2=${q(f.wonum.toUpperCase())}`,
    f.ponum && `prline.ponum=${q(f.ponum.toUpperCase())}`,
    f.itemnum && `prline.itemnum=${q(f.itemnum)}`,
    f.issuedAfter && `issuedate>=${oslcDate(f.issuedAfter)}`,
    f.issuedBefore && `issuedate<${oslcDate(f.issuedBefore)}`,
    f.overdue && `requireddate<${oslcNow()}`,
  ];
}

/** PO summary with receiving progress (from the latest approved revision). */
function toPrPo(po: PurchaseOrder, withLines: boolean) {
  const lines = po.poline ?? [];
  const full = lines.filter((l) => (l.orderqty ?? 0) > 0 && (l.receivedqty ?? 0) >= (l.orderqty ?? 0)).length;
  const any = lines.some((l) => (l.receivedqty ?? 0) > 0);
  return {
    ponum: po.ponum,
    revisionnum: po.revisionnum,
    formno: po.formno,
    description: po.description,
    status: po.status,
    potype: po.potype,
    vendor: po.vendor,
    vendorName: po.companies?.[0]?.name,
    purchaseAgent: po.purchaseagent,
    orderDate: po.orderdate,
    vendorDeliveryDate: po.vendeliverydate,
    currency: po.currencycode,
    totalCost: po.totalcost,
    totalCostUsd: po.totalbasecost,
    contractnum: po.contractrefnum,
    receipt: lines.length
      ? (full === lines.length ? "fully received" : any ? "partially received" : "not received")
      : undefined,
    receivedLines: lines.length ? `${full}/${lines.length}` : undefined,
    lines: withLines
      ? lines.map((l) => ({ polinenum: l.polinenum, itemnum: l.itemnum, orderqty: l.orderqty, receivedqty: l.receivedqty, linecost: l.linecost }))
      : undefined,
  };
}

/** Work-related PERSON fields only: never add birth date, gender, address, phone or card fields. */
const PERSON_SELECT =
  "personid,displayname,title,department,ct_discipline,wlocation,status,primaryemail,supervisor,delegate,delegatefromdate,delegatetodate";
/** Most names are stored without Vietnamese accents. */
const stripAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
const inList = (col: string, values: string[]) => `${col} in [${values.map(q).join(",")}]`;

/** Budget code without its year and group filler: "BD1-O3***-2027" → "BD1-O3", "BD1-O3100-2027" → "BD1-O31", "BDPOC-2027" → "". */
const budgetGroupPrefix = (code: string) => code.replace(/-\d{4}$/, "").replace(/^BDPOC$/, "").replace(/(?<=-[A-Z]\d*)[*0]+$/, "");

/** Returns a function giving a parent code's amounts as the sum of the detail codes (all levels) below it. */
function budgetRollUp(rows: BudgetCode[]) {
  const codes = new Set(rows.map((r) => r.budgetcode));
  const childrenOf = new Map<string, BudgetCode[]>();
  for (const r of rows) {
    if (r.parentcode) childrenOf.set(r.parentcode, [...(childrenOf.get(r.parentcode) ?? []), r]);
  }
  const details = (code: string, seen = new Set<string>()): BudgetCode[] => {
    if (seen.has(code)) return [];
    seen.add(code);
    return (childrenOf.get(code) ?? []).flatMap((c) => (c.haschild ? details(c.budgetcode, seen) : [c]));
  };
  // Codes whose parentcode does not exist in Maximo: no parent total can include them.
  const unlinked = rows
    .filter((r) => r.parentcode && !codes.has(r.parentcode))
    .flatMap((r) => (r.haschild ? details(r.budgetcode) : [r]));
  const total = (list: BudgetCode[], key: "approvedamt" | "utilizedamt" | "sbmtremain") =>
    round2(list.reduce((sum, r) => sum + (r[key] ?? 0), 0));

  return (parent: BudgetCode) => {
    const below = details(parent.budgetcode);
    const included = new Set(below.map((r) => r.budgetcode));
    const prefix = budgetGroupPrefix(parent.budgetcode);
    const missing = unlinked.filter((r) =>
      r.budgetyear === parent.budgetyear && r.budgetcode.startsWith(prefix) && !included.has(r.budgetcode));
    return {
      approvedamt: total(below, "approvedamt"),
      utilizedamt: total(below, "utilizedamt"),
      sbmtremain: total(below, "sbmtremain"),
      detailCodeCount: below.length,
      notIncluded: missing.length
        ? {
            reason: "Detail codes that look like part of this group but are not linked to it (their parent code does not exist in Maximo)",
            budgetcodes: missing.map((r) => r.budgetcode),
            approvedamt: total(missing, "approvedamt"),
            utilizedamt: total(missing, "utilizedamt"),
            sbmtremain: total(missing, "sbmtremain"),
          }
        : undefined,
    };
  };
}

export const maximoClient = {
  async fetchMaximo(endpoint: string, params: Record<string, string | number | undefined> = {}) {
    const url = new URL(`${config.baseUrl}${endpoint}`);

    // Always request lean payloads per Maximo REST best practices
    url.searchParams.append("lean", "1");
    url.searchParams.append("ignorecollectionref", "1");
    url.searchParams.append("ignorekeyref", "1");
    url.searchParams.append("ignorers", "1");

    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.append(key, String(value));
    }

    console.log(`[upstream] Requesting: ${url.toString()}`);

    const response = await fetch(url.toString(), {
      headers: {
        apikey: config.apiKey,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      throw new Error(`Maximo API error: ${response.status} ${response.statusText} - ${errorText}`);
    }

    return response.json();
  },

  /** Run an OSLC query against an object structure and validate the result. */
  async query<S extends z.ZodTypeAny>(objectStructure: string, query: OslcQuery, schema: S): Promise<z.infer<S>> {
    const where = (query.where ?? []).filter(Boolean).join(" and ");
    const raw = await this.fetchMaximo(`/api/os/${objectStructure}`, {
      "oslc.where": where || undefined,
      "oslc.select": query.select,
      "oslc.orderBy": query.orderBy,
      "oslc.pageSize": query.limit,
      pageno: query.pageno || undefined,
      "oslc.searchTerms": query.search && JSON.stringify(query.search.terms.replace(/"/g, "")),
      searchAttributes: query.search?.attributes,
    });
    return schema.parse(raw);
  },

  // ─────────────────────────────────────────────────
  // Work Order methods (oslcmxwodetail)
  // ─────────────────────────────────────────────────

  /**
   * Run one WO query per tag scope and merge by wonum. A tag can sit in the WO's own
   * `location` or in its Multi Assets list (MULTIASSETLOCCI); OSLC has no `or`, so
   * scope "both" = two queries. Each row gets `matchedBy`.
   */
  async queryWorkOrdersByTag(
    tag: string, scope: TagScope, exact: boolean,
    query: Omit<OslcQuery, "orderBy">,
  ): Promise<{ member: (WorkOrder & { matchedBy: string })[]; countByScope: Record<string, number>; totalPages: number }> {
    const v = exact ? q(tag) : like(tag);
    const conds: [string, string][] = [];
    if (scope !== "multiasset") conds.push(["location", `location=${v}`]);
    if (scope !== "location") conds.push(["multiasset", `multiassetlocci.location=${v}`]);

    const results = await Promise.all(conds.map(([, cond]) =>
      this.query("oslcmxwodetail", { ...query, where: [cond, ...(query.where ?? [])], orderBy: "-reportdate" }, WorkOrderCollectionSchema)));

    const merged = new Map<string, WorkOrder & { matchedBy: string }>();
    const countByScope: Record<string, number> = {};
    let totalPages = 0;
    results.forEach((res, i) => {
      const source = conds[i][0];
      countByScope[source] = res.responseInfo?.totalCount ?? res.member.length;
      totalPages = Math.max(totalPages, res.responseInfo?.totalPages ?? 1);
      for (const wo of res.member) {
        const prev = merged.get(wo.wonum);
        merged.set(wo.wonum, prev ? { ...prev, matchedBy: "both" } : { ...wo, matchedBy: source });
      }
    });
    const member = [...merged.values()].sort((a, b) => String(b.reportdate ?? "").localeCompare(String(a.reportdate ?? "")));
    return { member, countByScope, totalPages };
  },

  async searchWorkOrders(input: SearchWorkOrdersInput): Promise<unknown> {
    const {
      location, description, status, siteid, bdpocdiscipline,
      worktype, wopriority, schedFinishAfter, schedFinishBefore, limit = 10,
      plusgsafetycrit, plusgcomcrit, funcfailure, woclass = "WORKORDER", pageno, parent, notCompleted,
      tagScope = "both",
    } = input;

    // Parent filter: 'null' → top-level WOs only, 'notnull' → child WOs only,
    // any other value → exact match on parent WONUM.
    // OSLC null syntax: field!="*" means IS NULL, field="*" means IS NOT NULL.
    const parentCondition =
      parent === undefined ? undefined
      : parent === "null" ? `parent!="*"`
      : parent === "notnull" ? `parent="*"`
      : `parent=${q(parent)}`;

    const where = [
        `status!="CAN"`,
        description && `description=${like(description)}`,
        status && `status=${q(status)}`,
        // notCompleted=true → exclude all completed/closed statuses (backlog / open WOs)
        notCompleted && `status!="CHKCOMP" and status!="COMP" and historyflag=0`,
        siteid && `siteid=${q(siteid)}`,
        bdpocdiscipline && `bdpocdiscipline=${q(bdpocdiscipline)}`,
        worktype && `worktype=${q(worktype)}`,
        wopriority && `wopriority=${Number(wopriority)}`,
        schedFinishAfter && `schedfinish>=${q(schedFinishAfter)}`,
        schedFinishBefore && `schedfinish<${q(schedFinishBefore)}`,
        plusgsafetycrit !== undefined && `plusgsafetycrit=${plusgsafetycrit ? 1 : 0}`,
        plusgcomcrit !== undefined && `plusgcomcrit=${plusgcomcrit ? 1 : 0}`,
        funcfailure && `funcfailure=${q(funcfailure)}`,
        woclass && `woclass=${q(woclass)}`,
        parentCondition,
    ];
    const select = `${WO_SELECT_FIELDS},reportdate`;

    if (!location) {
      return this.query("oslcmxwodetail", { where, select, limit, pageno }, WorkOrderCollectionSchema);
    }
    const res = await this.queryWorkOrdersByTag(location, tagScope, false, { where, select, limit, pageno });
    return {
      member: res.member,
      responseInfo: {
        pagenum: pageno ?? 1,
        totalPages: res.totalPages,
        totalCountByScope: res.countByScope,
        ...(tagScope === "both" && {
          note: "Two queries merged (location + multi asset): each page may hold up to 2×limit WOs; " +
            "a WO found by both has matchedBy='both'. Sum of totalCountByScope may double-count those.",
        }),
      },
    };
  },

  async getWorkOrder(wonum: string, includeLabor?: boolean, includeMaterial?: boolean, includeTasks?: boolean, includeMultiAsset?: boolean, includeWorkLog?: boolean): Promise<WorkOrderCollection> {
    const select = [
      WO_SELECT_FIELDS_DETAIL,
      // Always fetched: the latest entry is returned by default, the full list on request.
      "worklog{logtype,createby,createdate,description,description_longdescription}",
      includeLabor && "wplabor{laborcode,craft,skilllevel,regularhours,quantity,linecost}",
      includeMaterial && "wpmaterial{itemnum,itemqty,storeloc,description,unitcost,linecost}",
      includeTasks && "woactivity{taskid,description,status,location,estdur}",
      includeMultiAsset && "multiassetlocci{location,assetnum,isprimary,progress,sequence,location.description}",
    ].filter(Boolean).join(",");

    const res = await this.query("oslcmxwodetail", { where: [`wonum=${q(wonum)}`], select }, WorkOrderCollectionSchema);
    if (includeMultiAsset) {
      for (const wo of res.member) {
        const rows: MultiAssetRow[] = (wo.multiassetlocci ?? []).map((m) => {
          const loc = m.location;
          return {
            location: typeof loc === "string" ? loc : m.$alias_this_attr$location,
            description: typeof loc === "object" ? loc.description : undefined,
            assetnum: m.assetnum,
            isprimary: m.isprimary,
            progress: m.progress,
            sequence: m.sequence,
          };
        });
        (wo as Record<string, unknown>).multiassetlocci = await this.withCritical(rows);
      }
    }
    for (const wo of res.member) {
      const rec = wo as Record<string, unknown>;
      const logs = (Array.isArray(rec.worklog) ? rec.worklog as Record<string, unknown>[] : [])
        .map((l) => ({
          createdate: str(l.createdate),
          createby: str(l.createby),
          logtype: str(l.logtype),
          summary: str(l.description),
          details: htmlToText(str(l.description_longdescription)),
        }))
        .sort((a, b) => String(b.createdate ?? "").localeCompare(String(a.createdate ?? "")));
      delete rec.worklog;
      rec.workLogCount = logs.length;
      if (includeWorkLog) rec.workLog = logs;
      else if (logs[0]) rec.latestWorkLog = logs[0];
      // Waiting for materials: the PR / PO being waited for is only written in the log or description text.
      if (wo.status === "WMATL") {
        rec.procurementRefs = extractProcurementRefs(logs, `${wo.description ?? ""}\n${htmlToText(wo.description_longdescription) ?? ""}`);
      }
    }
    return res;
  },

  async searchHistoryWOByTag(location: string, limit: number = 10, pageno?: number, tagScope: TagScope = "both"): Promise<unknown> {
    const res = await this.queryWorkOrdersByTag(location, tagScope, false, {
      where: [`woclass="WORKORDER"`, `status in ["COMP","CLOSE"]`],
      select: "wonum,description,reportdate,matusetrans{itemnum,description,issuetype,positivequantity}",
      limit,
      pageno,
    });
    return { member: res.member, responseInfo: { pagenum: pageno ?? 1, totalPages: res.totalPages, totalCountByScope: res.countByScope } };
  },

  /**
   * Maintenance statistics for one tag across WOs that name it in `location` and/or in
   * the Multi Assets list. Pages through up to SUMMARY_MAX_ROWS rows per scope.
   */
  async summarizeWorkOrdersByTag(input: {
    tag: string; tagScope?: TagScope; worktype?: string; reportedAfter?: string; reportedBefore?: string;
  }): Promise<Record<string, unknown>> {
    const { tag, tagScope = "both", worktype, reportedAfter, reportedBefore } = input;
    const PAGE = 500, SUMMARY_MAX_ROWS = 2000;
    const where = [
      `woclass="WORKORDER"`,
      `status!="CAN"`,
      worktype && `worktype=${q(worktype)}`,
      reportedAfter && `reportdate>=${oslcDate(reportedAfter)}`,
      reportedBefore && `reportdate<${oslcDate(reportedBefore)}`,
    ];
    const select = "wonum,description,status,worktype,pmnum,reportdate,schedfinish,actfinish";

    const rows = new Map<string, WorkOrder & { matchedBy: string }>();
    const countByScope: Record<string, number> = {};
    let truncated = false;
    for (let pageno = 1; ; pageno++) {
      const res = await this.queryWorkOrdersByTag(tag, tagScope, true, { where, select, limit: PAGE, pageno });
      if (pageno === 1) Object.assign(countByScope, res.countByScope);
      for (const wo of res.member) {
        const prev = rows.get(wo.wonum);
        rows.set(wo.wonum, prev && prev.matchedBy !== wo.matchedBy ? { ...prev, matchedBy: "both" } : wo);
      }
      if (pageno >= res.totalPages) break;
      if (pageno * PAGE >= SUMMARY_MAX_ROWS) { truncated = true; break; }
    }

    const all = [...rows.values()];
    const done = new Set(["COMP", "CLOSE", "CHKCOMP"]);
    const inc = (o: Record<string, number>, k: unknown) => { const key = String(k ?? "(none)"); o[key] = (o[key] ?? 0) + 1; };
    const byWorktype: Record<string, number> = {}, byStatus: Record<string, number> = {}, matchedBy: Record<string, number> = {};
    const byYear: Record<string, Record<string, number>> = {};
    const byPm: Record<string, number> = {};
    for (const wo of all) {
      inc(byWorktype, wo.worktype);
      inc(byStatus, wo.status);
      inc(matchedBy, wo.matchedBy);
      const year = String(wo.reportdate ?? "").slice(0, 4) || "(none)";
      inc((byYear[year] ??= {}), wo.worktype);
      if (wo.pmnum) inc(byPm, wo.pmnum);
    }
    const brief = (wo: WorkOrder & { matchedBy: string }) => ({
      wonum: wo.wonum, worktype: wo.worktype, status: wo.status, pmnum: wo.pmnum,
      schedfinish: wo.schedfinish, actfinish: wo.actfinish, description: wo.description, matchedBy: wo.matchedBy,
    });
    const byActfinish = (a: WorkOrder, b: WorkOrder) => String(b.actfinish ?? "").localeCompare(String(a.actfinish ?? ""));
    const completed = all.filter((wo) => done.has(String(wo.status)) && wo.actfinish).sort(byActfinish);
    const open = all.filter((wo) => !done.has(String(wo.status)))
      .sort((a, b) => String(a.schedfinish ?? "9999").localeCompare(String(b.schedfinish ?? "9999")));

    const critical = (await this.criticalLabels([tag])).get(tag);
    return {
      tag,
      ...(critical && { critical }),
      tagScope,
      filters: { worktype, reportedAfter, reportedBefore },
      totalCount: all.length,
      ...(truncated && { truncated: true, note: `Only the latest ${SUMMARY_MAX_ROWS} WOs per scope were counted — narrow the date range.` }),
      totalCountByScope: countByScope,
      matchedBy,
      byWorktype,
      byStatus,
      byYear: Object.fromEntries(Object.entries(byYear).sort(([a], [b]) => b.localeCompare(a))),
      byPmnum: Object.fromEntries(Object.entries(byPm).sort(([, a], [, b]) => b - a).slice(0, 10)),
      lastCompletedPM: completed.find((wo) => wo.worktype === "PM") && brief(completed.find((wo) => wo.worktype === "PM")!),
      lastCompleted: completed[0] && brief(completed[0]),
      openCount: open.length,
      openWorkOrders: open.slice(0, 20).map(brief),
    };
  },

  // ─────────────────────────────────────────────────
  // Purchase Order methods (mxpodetails) — CAN is always excluded
  // ─────────────────────────────────────────────────

  async queryPurchaseOrders(query: OslcQuery): Promise<PurchaseOrderCollection> {
    const parsed = await this.query("mxpodetails", query, PurchaseOrderCollectionSchema);
    parsed.member = filterLatestApprovedRevisions(parsed.member);
    return parsed;
  },

  async searchPurchaseOrders(input: SearchPurchaseOrdersInput): Promise<PurchaseOrderCollection> {
    const { vendor, formno, description, status, techpic, purchaseagent, potype, contractnum, fromDate, toDate, vendeliveryAfter, vendeliveryBefore, limit = 10, pageno } = input;

    return this.queryPurchaseOrders({
      where: [
        'status!="CAN"',
        vendor && `vendor=${like(vendor)}`,
        formno && `formno=${like(formno)}`,
        description && `description=${like(description)}`,
        status && `status=${q(status)}`,
        techpic && `techpic=${q(techpic)}`,
        purchaseagent && `purchaseagent=${q(purchaseagent)}`,
        potype && `potype=${q(potype)}`,
        contractnum && `contractrefnum=${q(contractnum)}`,
        fromDate && `orderdate>=${q(fromDate)}`,
        toDate && `orderdate<=${q(toDate)}`,
        vendeliveryAfter && `vendeliverydate>=${q(vendeliveryAfter)}`,
        vendeliveryBefore && `vendeliverydate<${q(vendeliveryBefore)}`,
      ],
      select: "ponum,revisionnum,description,status,vendor,companies{name},formno,potype,techpic,purchaseagent,orderdate,vendeliverydate,currencycode,totalcost,totalbasecost,contractrefnum,contractrefrev,contractrefid,siteid",
      orderBy: "-orderdate",
      limit,
      pageno,
    });
  },

  async searchPurchaseOrdersByBudget(input: SearchPurchaseOrdersByBudgetInput): Promise<PurchaseOrderCollection> {
    const { budgetcode, fromDate, toDate, limit = 10, pageno } = input;

    return this.queryPurchaseOrders({
      where: [
        'status!="CAN"',
        `poline.budgetcode=${like(budgetcode)}`,
        fromDate && `orderdate>=${q(fromDate)}`,
        toDate && `orderdate<=${q(toDate)}`,
      ],
      select: "ponum,description,status,vendor,companies{name},formno,potype,techpic,orderdate,totalbasecost,siteid",
      orderBy: "-orderdate",
      limit,
      pageno,
    });
  },

  /** Fetch full Purchase Order detail by PONUM, including line items. */
  async getPurchaseOrder(ponum: string): Promise<PurchaseOrderCollection> {
    return this.queryPurchaseOrders({
      where: [`ponum=${q(ponum)}`],
      select: "ponum,revisionnum,description,status,vendor,companies{name},formno,potype,techpic,orderdate,currencycode,totalcost,totalbasecost,contractrefnum,contractrefrev,contractrefid,siteid,vendeliverydate,poline{polinenum,itemnum,description,orderqty,unitcost,linecost,storeloc,receivedqty,budgetcode,linetype},xbgvposummary{budgetcode,description}",
    });
  },

  // ─────────────────────────────────────────────────
  // Blanket / frame contract methods (mxapipc)
  // ─────────────────────────────────────────────────

  /**
   * Contract value (maxvol of the effective revision) vs. the POs released against it
   * (contractrefnum, all contract revisions, latest approved PO revision, CAN excluded).
   * remainingValue = maxvol − committed cost (as Maximo "View Release Costs": a CLOSEd release counts only its received cost).
   */
  async getBlanketContract(input: GetBlanketContractInput) {
    const { ponum, includeReleases = true } = input;
    let contractnum = input.contractnum?.trim();
    const formno = input.formno?.trim();

    if (!contractnum && formno) {
      const nums = [...new Set((await this.query("mxapipc", {
        where: [`formno=${q(formno)}`, 'status!="CAN"'],
        select: "contractnum",
        limit: 50,
      }, ContractCollectionSchema)).member.map((c) => c.contractnum))];
      if (!nums.length) throw new Error(`No contract with formno ${formno} (or it is cancelled)`);
      if (nums.length > 1) throw new Error(`formno ${formno} matches several contracts (${nums.join(", ")}) — call again with contractnum`);
      contractnum = nums[0];
    }

    if (!contractnum && ponum) {
      const po = (await this.queryPurchaseOrders({
        where: [`ponum=${q(ponum)}`, 'status!="CAN"'],
        select: "ponum,revisionnum,status,potype,contractrefnum,contractrefrev",
      })).member[0];
      if (!po) throw new Error(`PO ${ponum} not found (or cancelled)`);
      if (!po.contractrefnum) {
        return { ponum, potype: po.potype, note: `PO ${ponum} is not released against a contract (no contractrefnum).` };
      }
      contractnum = po.contractrefnum;
    }
    if (!contractnum) throw new Error("Provide contractnum, formno or ponum");

    const revisions = (await this.query("mxapipc", {
      where: [`contractnum=${q(contractnum)}`, 'status!="CAN"'],
      select: CONTRACT_SELECT,
      orderBy: "-revisionnum",
      limit: 50,
    }, ContractCollectionSchema)).member;
    if (!revisions.length) throw new Error(`Contract ${contractnum} not found (or cancelled)`);

    const effective = revisions.find((r) => r.status && CONTRACT_EFFECTIVE_STATUSES.includes(r.status)) ?? revisions[0];
    const pending = revisions.find((r) => (r.revisionnum ?? 0) > (effective.revisionnum ?? 0));

    // All non-cancelled POs referencing the contract (any contract revision).
    const rows: PurchaseOrder[] = [];
    for (let pageno = 1; pageno <= CONTRACT_RELEASE_MAX_PAGES; pageno++) {
      const page = await this.query("mxpodetails", {
        where: [`contractrefnum=${q(contractnum)}`, 'status!="CAN"'],
        select: "ponum,revisionnum,description,status,potype,orderdate,currencycode,totalcost,totalbasecost,contractrefrev,poline{receivedtotalcost}",
        orderBy: "-orderdate",
        limit: CONTRACT_RELEASE_PAGE_SIZE,
        pageno,
      }, PurchaseOrderCollectionSchema);
      rows.push(...page.member);
      if (!page.responseInfo?.nextPage) break;
      if (pageno === CONTRACT_RELEASE_MAX_PAGES) throw new Error(`Contract ${contractnum} has more than ${CONTRACT_RELEASE_MAX_PAGES * CONTRACT_RELEASE_PAGE_SIZE} PO rows — too many to total.`);
    }
    const releases = filterLatestApprovedRevisions(rows);

    const currency = effective.currencycode;
    const round = (n: number) => Math.round(n * 100) / 100;
    const sameCcy = releases.filter((po) => !currency || !po.currencycode || po.currencycode === currency);
    const otherCcy = releases.filter((po) => !sameCcy.includes(po));
    const isApproved = (po: PurchaseOrder) => !!po.status && PO_APPROVED_STATUSES.includes(po.status);
    const received = (po: PurchaseOrder) => (po.poline ?? []).reduce((t, l) => t + (l.receivedtotalcost ?? 0), 0);
    // Same rule as Maximo "View Release Costs": a CLOSEd release only commits what was received;
    // its unreceived balance goes back to the contract.
    const committed = (po: PurchaseOrder) => (po.status === "CLOSE" ? received(po) : po.totalcost ?? 0);
    const total = (list: PurchaseOrder[], f: (po: PurchaseOrder) => number) => round(list.reduce((t, po) => t + f(po), 0));

    const committedList = sameCcy.filter(isApproved);
    const uncommittedList = sameCcy.filter((po) => !isApproved(po));
    const committedCost = total(committedList, committed);
    const amountReceived = total(committedList, received);
    const uncommittedCost = total(uncommittedList, (po) => po.totalcost ?? 0);
    const maxvol = effective.maxvol;
    const remaining = maxvol === undefined ? undefined : round(maxvol - committedCost);

    return {
      contractnum,
      contractid: effective.contractid,
      revisionnum: effective.revisionnum,
      status: effective.status,
      status_description: effective.status_description,
      contracttype: effective.contracttype,
      description: effective.description,
      vendor: effective.vendor,
      formno: effective.formno,
      purchaseagent: effective.purchaseagent,
      techpic: effective.techpic,
      startdate: effective.startdate,
      enddate: effective.enddate,
      currencycode: currency,
      contractValue: maxvol,
      canExceedValue: effective.canexceedvolume,
      committedCost,
      amountReceived,
      amountOnOrder: round(committedCost - amountReceived),
      uncommittedCost,
      remainingValue: remaining,
      remainingAfterUncommitted: remaining === undefined ? undefined : round(remaining - uncommittedCost),
      utilizationPct: maxvol ? round((committedCost / maxvol) * 100) : undefined,
      committedReleaseCount: committedList.length,
      uncommittedReleaseCount: uncommittedList.length,
      ...(remaining !== undefined && remaining < 0 && {
        exceeded: true,
        exceededNote: `Committed releases exceed the contract value by ${round(-remaining)} ${currency ?? ""}`.trim() + " — flag this to the user.",
      }),
      ...(pending && {
        pendingRevision: {
          revisionnum: pending.revisionnum, status: pending.status, status_description: pending.status_description,
          contractValue: pending.maxvol, enddate: pending.enddate,
        },
      }),
      ...(otherCcy.length && {
        otherCurrencyReleases: otherCcy.map((po) => ({ ponum: po.ponum, status: po.status, currencycode: po.currencycode, totalcost: po.totalcost, totalbasecost: po.totalbasecost })),
        otherCurrencyNote: `These POs are not in ${currency} and are NOT included in committedCost / remainingValue. Convert them (convert_to_usd / get_exchange_rate) before subtracting.`,
      }),
      ...(includeReleases && {
        releases: sameCcy.map((po) => ({
          ponum: po.ponum, revisionnum: po.revisionnum, potype: po.potype, status: po.status,
          committed: isApproved(po), orderdate: po.orderdate, description: po.description,
          totalcost: po.totalcost, receivedCost: round(received(po)),
          ...(isApproved(po) && { committedCost: round(committed(po)) }), contractrefrev: po.contractrefrev,
        })),
      }),
      revisions: revisions.map((r) => ({ revisionnum: r.revisionnum, contractid: r.contractid, status: r.status, contractValue: r.maxvol, enddate: r.enddate })),
    };
  },

  // ─────────────────────────────────────────────────
  // Vendor methods (mxvendor)
  // ─────────────────────────────────────────────────

  async searchVendors(input: SearchVendorInput): Promise<VendorCollection> {
    const { name, limit = 10, pageno } = input;
    return this.query("mxvendor", {
      where: ['type="V"', name && `name=${like(name)}`],
      select: "company,name,type,orgid",
      limit,
      pageno,
    }, VendorCollectionSchema);
  },

  // ─────────────────────────────────────────────────
  // Person methods (mxapiperson)
  // ─────────────────────────────────────────────────

  /** Search people; supervisor and delegate codes are resolved to names with a second query. */
  async searchPeople(input: SearchPersonInput) {
    const { name, title, department, discipline, limit = 20, pageno } = input;
    const personids = input.personids && uniq(input.personids.map((p) => p.trim().toUpperCase()));
    const supervisor = input.supervisor?.trim().toUpperCase();
    if (!personids?.length && ![name, title, department, discipline, supervisor].some((v) => v?.trim())) {
      throw new Error("Provide at least one filter: personids, name, title, department, discipline or supervisor");
    }
    const status = input.status ?? (personids?.length ? "ALL" : "ACTIVE");

    const search = (nameText?: string) => this.query("mxapiperson", {
      where: [
        !!personids?.length && inList("personid", personids),
        ...(nameText ?? "").split(/\s+/).filter(Boolean).map((word) => `displayname=${like(word)}`),
        title && `title=${like(title.trim())}`,
        department && `department=${q(department)}`,
        discipline && `ct_discipline=${q(discipline)}`,
        supervisor && `supervisor=${q(supervisor)}`,
        status !== "ALL" && `status=${q(status)}`,
      ],
      select: PERSON_SELECT,
      orderBy: "+displayname",
      limit: personids?.length ? 50 : limit,
      pageno,
    }, RowCollectionSchema);

    const plainName = name && stripAccents(name);
    let res = await search(plainName);
    // A few names are stored with accents.
    if (!res.member.length && name && plainName !== name) res = await search(name.normalize("NFC"));

    const related = uniq(res.member.flatMap((p) => [p.supervisor, p.delegate]));
    const names = new Map(related.length
      ? (await this.query("mxapiperson", {
          where: [inList("personid", related)], select: "personid,displayname", limit: related.length,
        }, RowCollectionSchema)).member.map((p) => [String(p.personid), str(p.displayname)])
      : []);

    const found = new Set(res.member.map((p) => String(p.personid)));
    return {
      member: res.member.map((p) => ({
        personid: p.personid,
        name: p.displayname,
        title: p.title,
        department: p.department,
        departmentName: p.department_description,
        discipline: p.ct_discipline,
        workLocation: p.wlocation,
        status: p.status,
        email: p.primaryemail,
        supervisor: p.supervisor,
        supervisorName: names.get(String(p.supervisor)),
        delegate: p.delegate,
        delegateName: names.get(String(p.delegate)),
        delegateFrom: p.delegatefromdate,
        delegateTo: p.delegatetodate,
      })),
      notFound: personids && orUndefined(personids.filter((id) => !found.has(id))),
      responseInfo: pagingInfo(res.responseInfo),
    };
  },

  // ─────────────────────────────────────────────────
  // Budget Code methods (oslcmxbudget)
  // ─────────────────────────────────────────────────

  /**
   * Search Budget Codes by budgetcode (partial match also matches an exact code).
   * Amounts typed on parent codes are unreliable in Maximo, so they are replaced by the
   * sum of all detail codes below the parent.
   */
  async getBudgetCodes(input: GetBudgetCodeInput): Promise<BudgetCodeCollection> {
    const { budgetcode, limit = 10, pageno } = input;
    const result = await this.query("oslcmxbudget", {
      where: [`budgetcode=${like(budgetcode)}`],
      select: "budgetcode,description,parentcode,haschild,budgetyear,deptcode,custodian,approvedamt,utilizedamt,sbmtremain",
      orderBy: "+budgetcode",
      limit,
      pageno,
    }, BudgetCodeCollectionSchema);
    if (!result.member.some((b) => b.haschild)) return result;

    const rollUp = budgetRollUp(await this.getBudgetTree());
    return { ...result, member: result.member.map((b) => (b.haschild ? { ...b, ...rollUp(b) } : b)) };
  },

  /** Every budget code (about 1,100 rows): some children sit in another budget year than their parent, so the year cannot be used as a filter. */
  async getBudgetTree(): Promise<BudgetCode[]> {
    const rows: BudgetCode[] = [];
    for (let pageno = 1; ; pageno++) {
      const res = await this.query("oslcmxbudget", {
        select: "budgetcode,parentcode,haschild,budgetyear,approvedamt,utilizedamt,sbmtremain",
        orderBy: "+budgetcode",
        limit: 1000,
        pageno,
      }, BudgetCodeCollectionSchema);
      rows.push(...res.member);
      if (pageno >= (res.responseInfo?.totalPages ?? 1)) return rows;
    }
  },

  // ─────────────────────────────────────────────────
  // Exchange Rate methods (mxl-excgrates)
  // ─────────────────────────────────────────────────

  /**
   * Look up the active exchange rate between two currencies for a given date.
   *
   * Maximo may store either the direct pair (e.g. EUR→USD) or the inverse
   * (e.g. USD→VND). The direct pair is tried first; otherwise the inverse is
   * used and inverted so that `normalizedRate` always means:
   * 1 unit of `currencycode` = N units of `currencycodeto`.
   *
   * @param asOfDate - Optional YYYY-MM-DD date to query (defaults to today).
   * @returns The normalized lookup result, or null when no active rate is found.
   */
  async getExchangeRate(
    currencycode: string,
    currencycodeto: string = "USD",
    asOfDate?: string,
  ): Promise<ExchangeRateLookupResult | null> {
    const from = currencycode.toUpperCase();
    const to = currencycodeto.toUpperCase();
    const refDate = asOfDate ?? new Date().toISOString().split("T")[0];

    const fetchRate = async (fromCcy: string, toCcy: string) => {
      const result = await this.query("mxl-excgrates", {
        where: [
          `currencycode=${q(fromCcy)}`,
          `currencycodeto=${q(toCcy)}`,
          `activedate<=${q(refDate)}`,
          `expiredate>=${q(refDate)}`,
        ],
        select: "currencycode,currencycodeto,activedate,expiredate,exchangerate",
        orderBy: "-activedate",
        limit: 1,
      }, ExchangeRateCollectionSchema);
      return result.member[0];
    };

    const toResult = (rec: NonNullable<Awaited<ReturnType<typeof fetchRate>>>, isInverse: boolean): ExchangeRateLookupResult => ({
      currencycode: from,
      currencycodeto: to,
      normalizedRate: !isInverse ? rec.exchangerate : rec.exchangerate !== 0 ? 1 / rec.exchangerate : 0,
      isInverse,
      rawRate: rec.exchangerate,
      rawCurrencyCode: rec.currencycode,
      rawCurrencyCodeTo: rec.currencycodeto,
      activedate: rec.activedate,
      expiredate: rec.expiredate,
    });

    const direct = await fetchRate(from, to);
    if (direct) return toResult(direct, false);

    const inverse = await fetchRate(to, from);
    if (inverse) return toResult(inverse, true);

    return null;
  },

  /**
   * Convert a monetary amount from a given currency to USD.
   * @returns The equivalent amount in USD, rounded to 6 decimal places.
   * @throws When no active exchange rate is found for the currency pair.
   */
  async convertToUsd(amount: number, currencycode: string): Promise<{
    amountUsd: number;
    currencycode: string;
    rateUsed: ExchangeRateLookupResult;
  }> {
    const rateInfo = await this.getExchangeRate(currencycode, "USD");
    if (!rateInfo) {
      throw new Error(
        `No active exchange rate found for ${currencycode.toUpperCase()} ↔ USD as of today. ` +
        `Please ensure the rate is configured in Maximo (mxl-excgrates).`,
      );
    }

    return {
      amountUsd: parseFloat((amount * rateInfo.normalizedRate).toFixed(6)),
      currencycode: currencycode.toUpperCase(),
      rateUsed: rateInfo,
    };
  },

  // ─────────────────────────────────────────────────
  // Location hierarchy methods (mxapilocation = LOCHIERARCHY root, mxapilocsystem)
  // ─────────────────────────────────────────────────

  async queryLocHierarchy(query: Omit<OslcQuery, "select">): Promise<LocHierarchyCollection> {
    return this.query("mxapilocation", { ...query, select: LOC_SELECT_FIELDS }, LocHierarchyCollectionSchema);
  },

  async searchLocations(input: SearchLocationsInput) {
    const { location, description, locType, locFunction, sce, pce, sceGroup, groupBy, systemid, includeDecommissioned, limit = 20, pageno } = input;
    if (!location && !description && !locType && !locFunction && sce === undefined && pce === undefined && !sceGroup) {
      throw new Error("Provide at least one of: location, description, locType, locFunction, sce, pce, sceGroup");
    }
    // LOCATIONS-rooted structure: attribute filters work at root level here.
    const where = [
        location && `location=${like(location)}`,
        description && `description=${like(description)}`,
        locType && eqOrBlank("bdpocloctype", locType),
        locFunction && eqOrBlank("bdpoclocfunction", locFunction),
        sce !== undefined && `plusgsafetycrit=${sce ? 1 : 0}`,
        pce !== undefined && `plusgcomcrit=${pce ? 1 : 0}`,
        sceGroup && eqOrBlank("bdpoclocgroup", sceGroup),
        !includeDecommissioned && `status!="DECOMMISSIONED"`,
    ];
    if (groupBy) return this.groupLocations(where, groupBy);
    const res = await this.query("mxapioperloc", {
      where,
      select: `location,${LOC_ATTR_FIELDS},lochierarchy{parent,systemid,children}`,
      orderBy: "+location",
      limit,
      pageno,
    }, OperLocCollectionSchema);
    return {
      responseInfo: pagingInfo(res.responseInfo),
      member: res.member.map((loc) => {
        const h = loc.lochierarchy?.find((r) => r.systemid === systemid);
        return {
          location: loc.location,
          parent: h?.parent,
          systemid: h ? systemid : undefined,
          ...locAttributes(loc),
          hasChildren: h?.children,
        };
      }),
    };
  },

  /** Server-side group-by count (Maximo `gbcols=...,count.*`), largest group first. */
  async groupLocations(where: (string | false | undefined)[], groupBy: (keyof typeof LOC_GROUP_COLUMNS)[]) {
    const cols = [...new Set(groupBy)].map((g) => LOC_GROUP_COLUMNS[g]);
    const raw = await this.fetchMaximo("/api/os/mxapioperloc", {
      "oslc.where": where.filter(Boolean).join(" and ") || undefined,
      gbcols: `${cols.join(",")},count.*`,
      gbsortby: "-count.*",
    });
    if (!Array.isArray(raw)) throw new Error("Unexpected group-by response from Maximo");
    const groups = raw.map((row: Record<string, unknown>) => {
      const g: Record<string, unknown> = {};
      for (const key of new Set(groupBy)) g[key] = row[LOC_GROUP_COLUMNS[key]] ?? "(blank)";
      if (groupBy.includes("sceGroup") && row.bdpoclocgroup_description) g.sceGroupDescription = row.bdpoclocgroup_description;
      g.count = Number(row.count ?? 0);
      return g;
    });
    return {
      groupBy,
      totalCount: groups.reduce((n, g) => n + (g.count as number), 0),
      groupCount: groups.length,
      groups,
    };
  },

  async getLocationChildren(input: GetLocationChildrenInput): Promise<{ tree: string; legend: string; root: LocationNode }> {
    const { location, systemid, depth = 1, includeDecommissioned, limit = 100 } = input;
    const self = await this.queryLocHierarchy({
      where: [`systemid=${q(systemid)}`, `location=${q(location)}`],
      limit: 1,
    });
    const root: LocationNode = self.member[0]
      ? toLocationNode(self.member[0])
      : { location, systemid, hasChildren: true }; // e.g. site root BD1 has no LOCHIERARCHY row of its own

    const expand = async (node: LocationNode, level: number): Promise<void> => {
      if (level > depth || node.hasChildren === false) return;
      const res = await this.queryLocHierarchy({
        where: [`systemid=${q(systemid)}`, `parent=${q(node.location)}`],
        orderBy: "+location",
        limit,
      });
      // Nested `locations.status` filters are unreliable on mxapilocation → filter here.
      const all = res.member.map(toLocationNode);
      node.children = includeDecommissioned ? all : all.filter((c) => c.status !== "DECOMMISSIONED");
      if ((res.responseInfo?.totalCount ?? 0) > all.length) node.childrenTruncated = true;
      await Promise.all(node.children.map((c) => expand(c, level + 1)));
    };
    await expand(root, 1);
    return { tree: renderTree(root), legend: TREE_LEGEND, root };
  },

  /**
   * PM coverage of a location sub-tree: for every tag under `location` (up to `depth`
   * levels), count WOs of `worktype` reported in the period whose own location is the tag
   * OR that list it in their Multi Assets list. Tags with no WO are "not covered".
   */
  async getPmCoverage(input: {
    location: string; systemid?: string; depth?: number; worktype?: string;
    reportedAfter: string; reportedBefore?: string; onlyCritical?: boolean;
  }): Promise<Record<string, unknown>> {
    const { location, systemid = "PRIMARY", depth = 2, worktype = "PM", reportedAfter, reportedBefore, onlyCritical } = input;
    const MAX_TAGS = 400, CHUNK = 80, PAGE = 500, MAX_PAGES = 6;

    const { root } = await this.getLocationChildren({ location, systemid, depth, limit: 200, includeDecommissioned: false });
    const nodes: LocationNode[] = [];
    let truncatedTree = false;
    const walk = (n: LocationNode) => {
      nodes.push(n);
      if (n.childrenTruncated) truncatedTree = true;
      n.children?.forEach(walk);
    };
    walk(root);
    let tags = nodes.filter((n) => !onlyCritical || n.critical);
    if (tags.length > MAX_TAGS) throw new Error(`${tags.length} tags under ${location} — too many; lower depth, pick a sub-system or set onlyCritical=true`);

    type Hit = { count: number; open: number; last?: { wonum: string; status?: string; reportdate?: string; actfinish?: string; matchedBy: string } };
    const hits = new Map<string, Hit>(tags.map((t) => [t.location, { count: 0, open: 0 }]));
    const seen = new Map<string, Set<string>>(); // tag → wonums (dedupe location + multiasset)
    const done = new Set(["COMP", "CLOSE", "CHKCOMP"]);
    const base = [
      `woclass="WORKORDER"`, `status!="CAN"`, `worktype=${q(worktype)}`,
      `reportdate>=${oslcDate(reportedAfter)}`,
      reportedBefore && `reportdate<${oslcDate(reportedBefore)}`,
    ];
    let truncatedWos = false;
    const record = (tag: string, wo: WorkOrder, matchedBy: string) => {
      const hit = hits.get(tag);
      if (!hit) return;
      const s = seen.get(tag) ?? new Set<string>();
      seen.set(tag, s);
      if (s.has(wo.wonum)) return;
      s.add(wo.wonum);
      hit.count++;
      if (!done.has(String(wo.status))) hit.open++;
      if (!hit.last || String(wo.reportdate ?? "") > String(hit.last.reportdate ?? "")) {
        hit.last = { wonum: wo.wonum, status: wo.status, reportdate: wo.reportdate, actfinish: wo.actfinish, matchedBy };
      }
    };

    const names = tags.map((t) => t.location);
    for (let i = 0; i < names.length; i += CHUNK) {
      const list = `[${names.slice(i, i + CHUNK).map(q).join(",")}]`;
      for (const [scope, cond] of [["location", `location in ${list}`], ["multiasset", `multiassetlocci.location in ${list}`]] as const) {
        for (let pageno = 1; ; pageno++) {
          const res = await this.query("oslcmxwodetail", {
            where: [cond, ...base],
            select: "wonum,status,location,reportdate,actfinish,multiassetlocci{location}",
            orderBy: "-reportdate", limit: PAGE, pageno,
          }, WorkOrderCollectionSchema);
          for (const wo of res.member) {
            if (scope === "location") record(String(wo.location), wo, "location");
            else for (const m of wo.multiassetlocci ?? []) if (typeof m.location === "string") record(m.location, wo, "multiasset");
          }
          if (pageno >= (res.responseInfo?.totalPages ?? 1)) break;
          if (pageno >= MAX_PAGES) { truncatedWos = true; break; }
        }
      }
    }

    // Open WOs past schedfinish, regardless of period: PM WOs are generated ahead
    // (lead time), so a late one may have been reported before reportedAfter.
    type Late = { wonum: string; status?: string; schedfinish?: string; daysLate: number; matchedBy: string };
    const lateByTag = new Map<string, Late[]>();
    const nowIso = new Date().toISOString();
    const addLate = (tag: string, wo: WorkOrder, matchedBy: string) => {
      if (!hits.has(tag) || !wo.schedfinish) return;
      const list = lateByTag.get(tag) ?? lateByTag.set(tag, []).get(tag)!;
      if (list.some((l) => l.wonum === wo.wonum)) return;
      const daysLate = Math.floor((Date.now() - new Date(wo.schedfinish).getTime()) / 86_400_000);
      list.push({ wonum: wo.wonum, status: wo.status, schedfinish: wo.schedfinish, daysLate, matchedBy });
    };
    for (let i = 0; i < names.length; i += CHUNK) {
      const list = `[${names.slice(i, i + CHUNK).map(q).join(",")}]`;
      for (const [scope, cond] of [["location", `location in ${list}`], ["multiasset", `multiassetlocci.location in ${list}`]] as const) {
        const res = await this.query("oslcmxwodetail", {
          where: [
            cond, `woclass="WORKORDER"`, `worktype=${q(worktype)}`, `historyflag=0`,
            `status!="CAN"`, `status!="COMP"`, `status!="CLOSE"`, `status!="CHKCOMP"`,
            `schedfinish<${q(nowIso.slice(0, 19))}`,
          ],
          select: "wonum,status,location,schedfinish,multiassetlocci{location}",
          orderBy: "+schedfinish", limit: 500,
        }, WorkOrderCollectionSchema);
        for (const wo of res.member) {
          if (scope === "location") addLate(String(wo.location), wo, "location");
          else for (const m of wo.multiassetlocci ?? []) if (typeof m.location === "string") addLate(m.location, wo, "multiasset");
        }
      }
    }

    // Route stops — context only, not coverage. A route WO reaches each stop as a child WO
    // (location) or a Multi Assets row, both counted above; counting by the `route` field
    // would double-count, since child WOs carry the route too.
    const routesByTag = new Map<string, Set<string>>();
    const tagsByRoute = new Map<string, string[]>();
    for (let i = 0; i < names.length; i += CHUNK) {
      const list = `[${names.slice(i, i + CHUNK).map(q).join(",")}]`;
      const res = await this.query("mxapiroutes", {
        where: [`route_stop.location in ${list}`],
        select: "route,description,route_stop{location}",
        limit: 500,
      }, RowCollectionSchema);
      for (const r of res.member) {
        const route = str(r.route);
        if (!route) continue;
        const stops = Array.isArray(r.route_stop) ? r.route_stop : [];
        for (const s of stops) {
          const tag = str((s as Record<string, unknown>).location);
          if (!tag || !hits.has(tag)) continue;
          (routesByTag.get(tag) ?? routesByTag.set(tag, new Set()).get(tag)!).add(route);
          (tagsByRoute.get(route) ?? tagsByRoute.set(route, []).get(route)!).push(tag);
        }
      }
    }
    const routes = [...tagsByRoute.keys()];
    const lastRouteWo = new Map<string, { wonum: string; status?: string; reportdate?: string }>();
    for (let i = 0; i < routes.length; i += CHUNK) {
      const list = `[${routes.slice(i, i + CHUNK).map(q).join(",")}]`;
      // Latest WO of each route regardless of period (helps explain long-interval routes).
      const last = await this.query("oslcmxwodetail", {
        where: [`route in ${list}`, `woclass="WORKORDER"`, `status!="CAN"`],
        select: "wonum,status,route,reportdate",
        orderBy: "-reportdate", limit: 1000,
      }, WorkOrderCollectionSchema);
      for (const wo of last.member) {
        const r = String(wo.route);
        if (!lastRouteWo.has(r)) lastRouteWo.set(r, { wonum: wo.wonum, status: wo.status, reportdate: wo.reportdate });
      }
    }

    // Active PM plans covering each tag (PM.location = tag, or PM.route has the tag as a stop),
    // with the next forecast date (PMFORECAST, via rel.pmforecast — not in the mxapipm OS).
    type Plan = { pmnum: string; description?: string; via: string; frequency?: number; frequnit?: string; lastcompdate?: string; nextdate?: string; nextForecast?: string };
    const plansByTag = new Map<string, Plan[]>();
    const now = new Date().toISOString();
    const pmSelect = "pmnum,description,location,route,frequency,frequnit,lastcompdate,nextdate,rel.pmforecast{forecastdate}";
    const addPlan = (tag: string, pm: Record<string, unknown>, via: string) => {
      if (!hits.has(tag)) return;
      const list = plansByTag.get(tag) ?? plansByTag.set(tag, []).get(tag)!;
      if (list.some((p) => p.pmnum === pm.pmnum)) return;
      const forecasts = (Array.isArray(pm.pmforecast) ? pm.pmforecast : [])
        .map((x) => str((x as Record<string, unknown>).forecastdate)).filter((d): d is string => !!d && d >= now.slice(0, 10)).sort();
      list.push({
        pmnum: String(pm.pmnum), description: str(pm.description), via,
        frequency: typeof pm.frequency === "number" ? pm.frequency : undefined, frequnit: str(pm.frequnit),
        lastcompdate: str(pm.lastcompdate), nextdate: str(pm.nextdate), nextForecast: forecasts[0],
      });
    };
    const pmQueries: [string[], string, (pm: Record<string, unknown>) => void][] = [
      [names, "location", (pm) => addPlan(String(pm.location), pm, "location")],
      [routes, "route", (pm) => { for (const tag of tagsByRoute.get(String(pm.route)) ?? []) addPlan(tag, pm, `route ${pm.route}`); }],
    ];
    for (const [values, field, apply] of pmQueries) {
      for (let i = 0; i < values.length; i += CHUNK) {
        const res = await this.query("mxapipm", {
          where: [`${field} in [${values.slice(i, i + CHUNK).map(q).join(",")}]`, `status="ACTIVE"`, `worktype=${q(worktype)}`],
          select: pmSelect, limit: 500,
        }, RowCollectionSchema);
        res.member.forEach(apply);
      }
    }
    const dueDate = (p: Plan) => p.nextForecast ?? p.nextdate;
    const planStatus = (tag: string): "noPlan" | "overdue" | "notDue" => {
      const plans = plansByTag.get(tag) ?? [];
      if (lateByTag.has(tag)) return "overdue";
      if (!plans.length) return "noPlan";
      return plans.some((p) => { const d = dueDate(p); return d && d < now; }) ? "overdue" : "notDue";
    };

    const row = (t: LocationNode) => {
      const h = hits.get(t.location)!;
      const rts = [...(routesByTag.get(t.location) ?? [])];
      const plans = plansByTag.get(t.location) ?? [];
      return {
        location: t.location, description: t.description, ...(t.critical && { critical: t.critical }),
        woCount: h.count, openCount: h.open, ...(h.last && { lastWo: h.last }),
        ...(h.count === 0 && { planStatus: planStatus(t.location) }),
        ...(lateByTag.has(t.location) && { late: true, lateOpenWos: lateByTag.get(t.location) }),
        ...(plans.length && { pmPlans: plans }),
        ...(rts.length && { routes: rts.map((route) => ({ route, lastRouteWo: lastRouteWo.get(route) })) }),
      };
    };
    const rank = (t: LocationNode) => {
      const s = planStatus(t.location);
      return (s === "overdue" ? 0 : s === "noPlan" ? 3 : 6) + (t.sce ? 0 : t.pce ? 1 : 2);
    };
    const notCovered = tags.filter((t) => hits.get(t.location)!.count === 0).sort((a, b) => rank(a) - rank(b));
    const covered = tags.filter((t) => hits.get(t.location)!.count > 0)
      .sort((a, b) => Number(lateByTag.has(b.location)) - Number(lateByTag.has(a.location)) || (a.sce ? 0 : a.pce ? 1 : 2) - (b.sce ? 0 : b.pce ? 1 : 2));
    const countStatus = (s: string) => notCovered.filter((t) => planStatus(t.location) === s).length;
    return {
      location, systemid, depth, worktype, period: { reportedAfter, reportedBefore },
      ...(onlyCritical && { onlyCritical }),
      summary: {
        tagCount: tags.length,
        coveredCount: covered.length,
        notCoveredCount: notCovered.length,
        notCoveredSce: notCovered.filter((t) => t.sce).length,
        notCoveredPce: notCovered.filter((t) => t.pce).length,
        notCoveredOverdue: countStatus("overdue"),
        notCoveredNoPlan: countStatus("noPlan"),
        notCoveredNotDue: countStatus("notDue"),
        lateOpenCount: lateByTag.size,
      },
      ...((truncatedTree || truncatedWos) && {
        truncated: true,
        note: truncatedTree ? "Some parents have more than 200 children; not all tags were checked." : "Too many WOs; counts may be low — shorten the period.",
      }),
      notCovered: notCovered.map(row),
      covered: covered.map(row),
    };
  },

  async getLocationAncestors(input: GetLocationAncestorsInput): Promise<{ location: string; systemid: string; tree: string; legend: string; path: LocationNode[] }> {
    const { location, systemid } = input;
    const path: LocationNode[] = [];
    let current: string | undefined = location;
    for (let i = 0; current && i < LOC_MAX_ANCESTOR_LEVELS; i++) {
      const res = await this.queryLocHierarchy({
        where: [`systemid=${q(systemid)}`, `location=${q(current)}`],
        limit: 1,
      });
      const row = res.member[0];
      if (!row) {
        if (i === 0) throw new Error(`Location ${location} not found in system ${systemid}`);
        path.push({ location: current, systemid }); // top node (site) without its own row
        break;
      }
      path.push(toLocationNode(row));
      current = row.parent;
    }
    // root → ... → requested location, rendered as a single-branch tree
    path.reverse();
    const tree = path.map((n, i) => (i === 0 ? "" : "    ".repeat(i - 1) + "└── ") + treeLine(n)).join("\n");
    return { location, systemid, tree, legend: TREE_LEGEND, path };
  },

  async listLocationSystems(input: ListLocationSystemsInput) {
    const { location, query, limit = 100 } = input;
    if (location) {
      const rows = await this.queryLocHierarchy({ where: [`location=${q(location)}`], limit: 50 });
      if (rows.member.length === 0) throw new Error(`Location ${location} not found`);
      const systems = await this.query("mxapilocsystem", {
        where: [`systemid in [${rows.member.map((r) => q(r.systemid ?? "")).join(",")}]`],
        select: "systemid,description,primarysystem",
        limit: 50,
      }, LocSystemCollectionSchema);
      const desc = new Map(systems.member.map((s) => [s.systemid, s.description]));
      return {
        location,
        description: rows.member[0].locations?.[0]?.description,
        systems: rows.member.map((r) => ({
          systemid: r.systemid,
          systemDescription: desc.get(r.systemid ?? ""),
          parent: r.parent,
        })),
      };
    }
    const res = await this.query("mxapilocsystem", {
      where: [query && `description=${like(query)}`],
      select: "systemid,description,primarysystem",
      orderBy: "+systemid",
      limit,
    }, LocSystemCollectionSchema);
    return {
      responseInfo: pagingInfo(res.responseInfo),
      member: res.member.map(({ systemid, description, primarysystem }) => ({ systemid, description, primarysystem })),
    };
  },
  // ─────────────────────────────────────────────────
  // Action Tracking (REP_PLUSGACT) & Investigation (REP_PLUSGINV) methods
  // ─────────────────────────────────────────────────

  /** Generic server-side group-by count on an object structure, largest group first. */
  async groupCount<K extends string>(os: string, where: (string | false | undefined)[], columns: Record<K, string>, groupBy: K[], search?: OslcQuery["search"], statusLabels?: Record<string, string>) {
    const keys = [...new Set(groupBy)];
    const raw = await this.fetchMaximo(`/api/os/${os}`, {
      "oslc.where": where.filter(Boolean).join(" and ") || undefined,
      gbcols: `${keys.map((k) => columns[k]).join(",")},count.*`,
      gbsortby: "-count.*",
      "oslc.searchTerms": search && JSON.stringify(search.terms.replace(/"/g, "")),
      searchAttributes: search?.attributes,
    });
    if (!Array.isArray(raw)) throw new Error("Unexpected group-by response from Maximo");
    const groups = raw.map((row: Record<string, unknown>) => {
      const g: Record<string, unknown> = {};
      for (const k of keys) {
        g[k] = row[columns[k]] ?? "(blank)";
        const desc = (k === "status" && statusLabels?.[String(g[k])]) || row[`${columns[k]}_description`];
        if (desc && desc !== g[k]) g[`${k}Description`] = desc;
      }
      g.count = Number(row.count ?? 0);
      return g;
    });
    return { groupBy: keys, totalCount: groups.reduce((n, g) => n + (g.count as number), 0), groupCount: groups.length, groups };
  },

  /**
   * SCE / PCE label per tag (one mxapioperloc request for all tags).
   * Returns only critical tags; failures are swallowed (highlighting is best effort).
   */
  async criticalLabels(locations: unknown[]): Promise<Map<string, string>> {
    const tags = [...new Set(locations.map(str).filter((t): t is string => !!t))];
    const labels = new Map<string, string>();
    if (tags.length === 0) return labels;
    try {
      const res = await this.query("mxapioperloc", {
        where: [`location in [${tags.map(q).join(",")}]`],
        select: `location,${LOC_ATTR_FIELDS}`,
        limit: tags.length,
      }, OperLocCollectionSchema);
      for (const loc of res.member) {
        const label = criticalLabel(loc);
        if (label) labels.set(loc.location, label);
      }
    } catch (e) {
      console.error("[criticalLabels] lookup failed:", e instanceof Error ? e.message : e);
    }
    return labels;
  },

  /**
   * Spare Parts tab (SPAREPART) of the asset(s) installed at each tag. An asset can have 1000+ parts
   * and Maximo returns child rows in full, so filtering and paging are done here, per asset.
   */
  async getSparePartsByTag({ locations, search, itemStatus, differencesOnly, limit = 50, pageno = 1 }: GetSparePartsByTagInput) {
    const tags = uniq(locations.map((t) => t.trim().toUpperCase()));
    if (differencesOnly && tags.length < 2) throw new Error("differencesOnly needs at least two tags");
    // Descriptions contain non-breaking spaces; \s covers them.
    const normalize = (v: unknown) => stripAccents(String(v ?? "")).toLowerCase().replace(/\s+/g, " ").trim();
    const words = normalize(search).split(" ").filter(Boolean);
    const res = await this.query("mxapiassetspare", {
      where: [inList("location", tags)],
      select: "assetnum,location,description,status,rel.sparepart{itemnum,quantity,remarks,item.description,item.status,item.issueunit}",
      orderBy: "+location,+assetnum",
      limit: 200,
    }, AssetSpareCollectionSchema);
    const labels = await this.criticalLabels(tags);
    // itemnum → total quantity, per tag (used by differencesOnly).
    const quantities = new Map(tags.map((t) => [t, new Map<string, number>()]));
    for (const a of res.member) {
      const byItem = quantities.get(String(a.location));
      for (const s of a.sparepart ?? []) byItem?.set(String(s.itemnum), (byItem.get(String(s.itemnum)) ?? 0) + (s.quantity ?? 0));
    }
    const differs = (itemnum?: string) => new Set(tags.map((t) => quantities.get(t)?.get(String(itemnum)))).size > 1;
    return {
      truncated: (res.responseInfo?.totalPages ?? 1) > 1 || undefined,
      tags: tags.map((location) => {
        const assets = res.member.filter((a) => a.location === location).map((a) => {
          const spareParts = (a.sparepart ?? []).map((s) => ({
            itemnum: s.itemnum ?? undefined,
            description: s.item?.description ?? undefined,
            quantity: s.quantity ?? undefined,
            issueUnit: s.item?.issueunit ?? undefined,
            itemStatus: s.item?.status ?? undefined,
            remarks: s.remarks ?? undefined,
          })).sort((x, y) => String(x.itemnum).localeCompare(String(y.itemnum), undefined, { numeric: true }));
          const matches = spareParts.filter((p) => {
            const text = normalize(`${p.itemnum} ${p.description}`);
            return words.every((w) => text.includes(w)) &&
              (!itemStatus || p.itemStatus === itemStatus) &&
              (!differencesOnly || differs(p.itemnum));
          });
          const statusCounts: Record<string, number> = {};
          for (const p of spareParts) statusCounts[p.itemStatus ?? "(blank)"] = (statusCounts[p.itemStatus ?? "(blank)"] ?? 0) + 1;
          return {
            assetnum: a.assetnum,
            description: a.description ?? undefined,
            status: a.status ?? undefined,
            sparePartCount: spareParts.length,
            statusCounts,
            matchCount: matches.length,
            pagenum: pageno,
            totalPages: Math.ceil(matches.length / limit),
            spareParts: matches.slice((pageno - 1) * limit, pageno * limit),
          };
        });
        const note = assets.length === 0
          ? "No asset found at this tag (check the exact tag with search_locations)."
          : assets.every((a) => a.sparePartCount === 0)
            ? "The asset exists but no spare part is registered on it in Maximo."
            : assets.every((a) => a.matchCount === 0)
              ? "Spare parts are registered at this tag (see sparePartCount) but none matches the filters."
              : undefined;
        return { location, critical: labels.get(location), assets, note };
      }),
    };
  },

  /** Attach `critical` (SCE/PCE label) to rows that have a location. */
  async withCritical<T extends { location?: unknown }>(rows: T[]): Promise<(T & { critical?: string })[]> {
    const labels = await this.criticalLabels(rows.map((r) => r.location));
    return rows.map((r) => {
      const critical = labels.get(String(r.location));
      return critical ? { ...r, critical } : r;
    });
  },

  async searchActionTracking(input: SearchActionTrackingInput) {
    const { limit = 20, pageno, ...filter } = input;
    const res = await this.query(ACT_OS, {
      where: actionWhere(filter),
      search: searchOf(filter.query, ACT_SEARCH_ATTRS),
      select: ACT_LIST_FIELDS,
      orderBy: filter.overdue || filter.dueWithinDays || filter.openOnly ? "+hse_act_deadline" : "-reportdate",
      limit,
      pageno,
    }, RowCollectionSchema);
    return {
      responseInfo: pagingInfo(res.responseInfo),
      member: await this.withCritical(res.member.map((r) => toAction(r))),
    };
  },

  async summarizeActionTracking(input: SummarizeActionTrackingInput) {
    const { groupBy, ...filter } = input;
    return this.groupCount(ACT_OS, actionWhere(filter), ACT_GROUP_COLUMNS, groupBy, searchOf(filter.query, ACT_SEARCH_ATTRS), ACT_STATUS_LABEL);
  },

  /** Short summaries of related records, grouped by class (one request per class). */
  async describeRelatedRecords(related: RelatedRecord[] = []) {
    const keysOf = (...classes: string[]) =>
      [...new Set(related.filter((r) => classes.includes(r.relatedrecclass ?? "")).map((r) => r.relatedreckey ?? r.relatedrecwonum).filter((k): k is string => !!k))];
    const invKeys = keysOf("INVESTIGATION", "INCIDENT");
    const woKeys = keysOf("WORKORDER");
    const actKeys = keysOf("ACTTRACK");
    const byKey = new Map<string, Record<string, unknown>>();
    await Promise.all([
      invKeys.length && this.query(INV_OS, { where: [`ticketid in [${invKeys.map(q).join(",")}]`], select: INV_LIST_FIELDS, limit: invKeys.length }, RowCollectionSchema)
        .then((r) => r.member.forEach((m) => byKey.set(String(m.ticketid), toInvestigation(m)))),
      woKeys.length && this.query("oslcmxwodetail", { where: [`wonum in [${woKeys.map(q).join(",")}]`], select: "wonum,description,status,worktype,location,actfinish", limit: woKeys.length }, RowCollectionSchema)
        .then((r) => r.member.forEach((m) => byKey.set(String(m.wonum), { wonum: m.wonum, description: m.description, status: m.status, worktype: m.worktype, location: m.location, completedDate: m.actfinish }))),
      actKeys.length && this.query(ACT_OS, { where: [`wonum in [${actKeys.map(q).join(",")}]`], select: ACT_LIST_FIELDS, limit: actKeys.length }, RowCollectionSchema)
        .then((r) => r.member.forEach((m) => byKey.set(String(m.wonum), toAction(m)))),
    ]);
    return related.map((r) => {
      const key = r.relatedreckey ?? r.relatedrecwonum;
      return { class: r.relatedrecclass, relation: r.relatetype, key, record: key ? byKey.get(key) : undefined };
    });
  },

  async getActionTracking(input: GetActionTrackingInput) {
    const wonum = recordKey(input.id);
    const res = await this.query(ACT_OS, {
      where: [`wonum=${q(wonum)}`, `status!="CAN"`],
      select: ACT_DETAIL_FIELDS,
      limit: 1,
    }, RowCollectionSchema);
    const row = res.member[0];
    if (!row) throw new Error(`Action ${input.id} not found (or cancelled)`);
    const [action] = await this.withCritical([toAction(row, true)]);
    return { ...action, relatedRecords: await this.describeRelatedRecords(row.relatedrecord) };
  },

  async searchInvestigations(input: SearchInvestigationsInput) {
    const { groupBy, limit = 20, pageno } = input;
    const where = investigationWhere(input);
    const search = searchOf(input.query, INV_SEARCH_ATTRS);
    if (groupBy) return this.groupCount(INV_OS, where, INV_GROUP_COLUMNS, groupBy, search, INV_STATUS_LABEL);
    const res = await this.query(INV_OS, { where, search, select: INV_LIST_FIELDS, orderBy: "-reportdate", limit, pageno }, RowCollectionSchema);
    return {
      responseInfo: pagingInfo(res.responseInfo),
      member: await this.withCritical(res.member.map((r) => toInvestigation(r))),
    };
  },

  async getInvestigationRow(id: string, select: string) {
    const ticketid = recordKey(id);
    const res = await this.query(INV_OS, {
      where: [`ticketid=${q(ticketid)}`, `status!="CANCELED"`],
      select,
      limit: 1,
    }, RowCollectionSchema);
    const row = res.member[0];
    if (!row) throw new Error(`Investigation ${id} not found (or cancelled)`);
    return row;
  },

  async getInvestigation(input: GetInvestigationInput) {
    const row = await this.getInvestigationRow(input.id, INV_DETAIL_FIELDS);
    const [inv] = await this.withCritical([toInvestigation(row, true)]);
    const related = await this.describeRelatedRecords(row.relatedrecord);
    const actions = related.filter((r) => r.class === "ACTTRACK");
    const open = actions.filter((a) => isOpenAction((a.record as { status?: unknown } | undefined)?.status)).length;
    return {
      ...inv,
      actionSummary: { total: actions.length, open, closed: actions.length - open },
      relatedRecords: related,
    };
  },

  async listActionsByInvestigation(input: ListActionsByInvestigationInput) {
    const { investigationId, includeClosed = true } = input;
    const row = await this.getInvestigationRow(investigationId, INV_LIST_FIELDS);
    const res = await this.query(ACT_OS, {
      where: [
        `status!="CAN"`,
        !includeClosed && `status in [${ACT_OPEN_STATUS.map(q).join(",")}]`,
        `relatedrecord.relatedreckey=${q(String(row.ticketid))}`,
      ],
      select: `${ACT_LIST_FIELDS},plusgactionsumm,hse_root_causes,hse_sub_cause`,
      orderBy: "+hse_act_deadline",
      limit: 200,
    }, RowCollectionSchema);
    const actions = res.member.map((r) => ({
      ...toAction(r),
      actionSummary: r.plusgactionsumm,
      rootCause: r.hse_root_causes,
      subCause: r.hse_sub_cause,
    }));
    const statusCounts: Record<string, number> = {};
    for (const a of actions) statusCounts[String(a.status)] = (statusCounts[String(a.status)] ?? 0) + 1;
    const [investigation] = await this.withCritical([toInvestigation(row)]);
    return {
      investigation,
      summary: {
        total: actions.length,
        open: actions.filter((a) => isOpenAction(a.status)).length,
        overdue: actions.filter((a) => a.overdue).length,
        byStatus: statusCounts,
      },
      actions: await this.withCritical(actions),
    };
  },

  // ─────────────────────────────────────────────────
  // Purchase Requisition methods (mxapipr) — CAN is always excluded
  // ─────────────────────────────────────────────────

  async searchPurchaseRequisitions(input: SearchPurchaseRequisitionsInput) {
    const { limit = 10, pageno, ...filter } = input;
    const res = await this.query(PR_OS, {
      where: prWhere(filter),
      select: PR_LIST_FIELDS,
      orderBy: filter.overdue ? "+requireddate" : "-issuedate",
      limit,
      pageno,
    }, RowCollectionSchema);
    return { responseInfo: pagingInfo(res.responseInfo), member: res.member.map(toPr) };
  },

  async summarizePurchaseRequisitions(input: SummarizePurchaseRequisitionsInput) {
    const { groupBy, ...filter } = input;
    const wantGroup = groupBy.includes("statusGroup");
    const wantStatus = groupBy.includes("status");
    const cols = groupBy.filter((k): k is Exclude<typeof k, "statusGroup"> => k !== "statusGroup");
    if (wantGroup && !wantStatus) cols.unshift("status");
    const res = await this.groupCount(PR_OS, prWhere(filter), PR_GROUP_COLUMNS, cols, undefined, PR_STATUS_LABEL);
    if (!wantGroup) return res;

    // statusGroup is not a Maximo column: derive it from status, then merge groups.
    const merged = new Map<string, Record<string, unknown>>();
    for (const g of res.groups) {
      const row: Record<string, unknown> = {};
      for (const k of groupBy) row[k] = k === "statusGroup" ? prStatusGroup(g.status) ?? "(other)" : g[k];
      if (wantStatus) row.statusDescription = g.statusDescription;
      for (const k of groupBy) if (k !== "status" && k !== "statusGroup" && g[`${k}Description`]) row[`${k}Description`] = g[`${k}Description`];
      const key = JSON.stringify(groupBy.map((k) => row[k]));
      const prev = merged.get(key);
      if (prev) prev.count = (prev.count as number) + (g.count as number);
      else merged.set(key, { ...row, count: g.count });
    }
    const groups = [...merged.values()].sort((a, b) => (b.count as number) - (a.count as number));
    return { groupBy, totalCount: res.totalCount, groupCount: groups.length, groups };
  },

  /** PR rows by prnum, else by form number (several PRs may share one formno). */
  async findPrRows(id: string, select: string): Promise<MaximoRow[]> {
    const key = id.trim().toUpperCase();
    for (const col of ["prnum", "formno"]) {
      const res = await this.query(PR_OS, { where: [`${col}=${q(key)}`, `status!="CAN"`], select, limit: 20 }, RowCollectionSchema);
      if (res.member.length) return res.member;
    }
    throw new Error(`Purchase requisition ${id} not found (or cancelled)`);
  },

  /** Latest approved revision of each PO (CAN excluded), with receiving progress. */
  async prPurchaseOrders(ponums: string[], withLines: boolean) {
    if (!ponums.length) return [];
    const res = await this.queryPurchaseOrders({
      where: ['status!="CAN"', `ponum in [${ponums.map(q).join(",")}]`],
      select: PR_PO_SELECT,
      limit: 200,
    });
    return res.member.map((po) => toPrPo(po, withLines));
  },

  /** Short WO summaries (with SCE / PCE label) for the WOs PR lines were raised for. */
  async prWorkOrders(wonums: string[]) {
    if (!wonums.length) return [];
    const res = await this.query("oslcmxwodetail", {
      where: [`wonum in [${wonums.map(q).join(",")}]`],
      select: "wonum,description,status,worktype,location",
      limit: wonums.length,
    }, RowCollectionSchema);
    return this.withCritical(res.member.map((w) => ({
      wonum: w.wonum, description: w.description, status: w.status, worktype: w.worktype, location: w.location,
    })));
  },

  async getPurchaseRequisition(input: GetPurchaseRequisitionInput) {
    const rows = await this.findPrRows(input.id, PR_DETAIL_FIELDS);
    if (rows.length > 1) {
      return {
        message: `${rows.length} PRs share form number ${input.id}. Call get_purchase_requisition again with one prnum.`,
        matches: rows.map(toPr),
      };
    }
    const row = rows[0];
    const lines = prLines(row);
    const ponums = uniq(lines.map((l) => l.ponum));
    const wonums = uniq(lines.map((l) => l.wonum2));
    const [purchaseOrders, workOrders] = await Promise.all([this.prPurchaseOrders(ponums, false), this.prWorkOrders(wonums)]);
    const history = (Array.isArray(row.prstatus) ? row.prstatus as Record<string, unknown>[] : [])
      .map((s) => ({ status: s.status, statusDescription: PR_STATUS_LABEL[String(s.status)], date: str(s.changedate), by: s.changeby }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const memos = prMemos(row);
    return {
      ...toPr(row),
      memoReferences: memoReferences(memos[0]?.memo),
      shipTo: row.shipto,
      priority: row.priority_description ?? row.priority,
      longDescription: htmlToText(str(row.description_longdescription)),
      lines: lines
        .map((l) => ({
          prlinenum: l.prlinenum, itemnum: l.itemnum, description: l.description, linetype: l.linetype,
          orderqty: l.orderqty, orderunit: l.orderunit, unitcost: l.unitcost, linecost: l.linecost,
          budgetcode: l.budgetcode, requiredDeliveryDate: l.reqdeliverydate, storeloc: l.storeloc, vendor: l.vendor,
          wonum: l.wonum2, ponum: l.ponum, polinenum: l.polinenum,
        }))
        .sort((a, b) => Number(a.prlinenum ?? 0) - Number(b.prlinenum ?? 0)),
      purchaseOrders,
      workOrders,
      statusHistory: history,
      workflowMemos: memos,
    };
  },

  /**
   * PR → PO → receiving chain, starting from a PR (prnum / formno), a PO or a WO.
   * PRs in TBPROCEED are followed one hop to the PR / PO numbers quoted in their last memo.
   */
  async traceProcurementChain(input: TraceProcurementChainInput) {
    const { prnum, ponum, wonum } = input;
    if ([prnum, ponum, wonum].filter(Boolean).length !== 1) throw new Error("Give exactly one of prnum, ponum or wonum");

    const byLink = async (col: string, value: string) =>
      (await this.query(PR_OS, { where: [`${col}=${q(value.trim().toUpperCase())}`, `status!="CAN"`], select: PR_TRACE_FIELDS, limit: 50 }, RowCollectionSchema)).member;
    const startRows = prnum ? await this.findPrRows(prnum, PR_TRACE_FIELDS)
      : ponum ? await byLink("prline.ponum", ponum)
      : await byLink("prline.wonum2", wonum!);

    // Follow TBPROCEED memos one hop: quoted keys may be PRs or POs (same number format).
    const seen = new Set(startRows.map((r) => String(r.prnum)));
    const refs = startRows.filter((r) => r.status === "TBPROCEED").map((r) => memoReferences(prMemos(r)[0]?.memo)).filter((r) => !!r);
    const refKeys = uniq(refs.flatMap((r) => r.keys));
    const refFormnos = uniq(refs.flatMap((r) => r.formnos));
    const followed: MaximoRow[] = [];
    for (const [col, values] of [["prnum", refKeys], ["formno", refFormnos]] as const) {
      if (!values.length) continue;
      const res = await this.query(PR_OS, { where: [`${col} in [${values.map(q).join(",")}]`, `status!="CAN"`], select: PR_TRACE_FIELDS, limit: 50 }, RowCollectionSchema);
      for (const r of res.member) if (!seen.has(String(r.prnum))) { seen.add(String(r.prnum)); followed.push(r); }
    }

    const allRows = [...startRows, ...followed];
    const ponums = uniq([...allRows.flatMap((r) => prLines(r).map((l) => l.ponum)), ...refKeys, ...(ponum ? [ponum.toUpperCase()] : [])]);
    const wonums = uniq(allRows.flatMap((r) => prLines(r).map((l) => l.wonum2)));
    const [purchaseOrders, workOrders] = await Promise.all([this.prPurchaseOrders(ponums, true), this.prWorkOrders(wonums)]);
    const poByNum = new Map(purchaseOrders.map((p) => [String(p.ponum), p]));

    const toChain = (row: MaximoRow, via?: string) => {
      const lines = prLines(row).map((l) => {
        const po = str(l.ponum) ? poByNum.get(String(l.ponum)) : undefined;
        const pol = po?.lines?.find((x) => x.polinenum === l.polinenum);
        return {
          prlinenum: l.prlinenum, itemnum: l.itemnum, description: l.description, orderqty: l.orderqty, orderunit: l.orderunit,
          linecost: l.linecost, wonum: l.wonum2, ponum: l.ponum, polinenum: l.polinenum,
          poStatus: po?.status, receivedqty: pol?.receivedqty,
        };
      }).sort((a, b) => Number(a.prlinenum ?? 0) - Number(b.prlinenum ?? 0));
      const transferred = row.status === "TBPROCEED";
      const refs = transferred ? memoReferences(prMemos(row)[0]?.memo) : undefined;
      const continuedOn = refs && {
        purchaseOrders: orUndefined(refs.keys.filter((k) => poByNum.has(k))),
        requisitions: orUndefined(followed.filter((f) => refs.keys.includes(String(f.prnum)) || refs.formnos.includes(String(f.formno))).map((f) => String(f.prnum))),
      };
      return {
        ...toPr(row),
        followedFrom: via,
        continuedOn: continuedOn && (continuedOn.purchaseOrders || continuedOn.requisitions) ? continuedOn : undefined,
        // Lines of a transferred PR are handled elsewhere, so they are not "waiting for a PO".
        linesWithoutPo: transferred ? undefined : lines.filter((l) => !l.ponum).length,
        lines,
      };
    };
    const followedFrom = (r: MaximoRow) => {
      const src = startRows.find((s) => {
        const m = memoReferences(prMemos(s)[0]?.memo);
        return m && (m.keys.includes(String(r.prnum)) || m.formnos.includes(String(r.formno)));
      });
      return src ? `memo of ${src.prnum}` : undefined;
    };

    const requisitions = [...startRows.map((r) => toChain(r)), ...followed.map((r) => toChain(r, followedFrom(r)))];
    return {
      start: prnum ? { prnum } : ponum ? { ponum } : { wonum },
      summary: {
        requisitions: requisitions.length,
        transferred: requisitions.filter((r) => r.status === "TBPROCEED").length,
        linesWithoutPo: requisitions.reduce((n, r) => n + (r.linesWithoutPo ?? 0), 0),
        purchaseOrders: purchaseOrders.length,
        fullyReceivedPOs: purchaseOrders.filter((p) => p.receipt === "fully received").length,
      },
      requisitions,
      purchaseOrders: purchaseOrders.map(({ lines, ...p }) => p),
      workOrders: orUndefined(workOrders),
      notFound: orUndefined(ponums.filter((p) => !poByNum.has(p) && !seen.has(p))),
    };
  },
};
