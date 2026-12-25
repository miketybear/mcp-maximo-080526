// ─────────────────────────────────────────────────
// Enum constants (single source of truth)
// ─────────────────────────────────────────────────

/**
 * Known Maximo Work Order statuses (CAN is intentionally omitted — cancelled
 * work orders must never be requested or returned).
 *
 * Completion boundary:
 *   NOT completed → WAPPR | APPR | SCHED | INPRG | WMATL
 *   Completed     → CHKCOMP | COMP | CLOSE
 *
 * Status details:
 *   WAPPR   – Waiting for Approval (created, not yet approved)
 *   APPR    – Approved (ready to be scheduled/executed)
 *   INPRG   – In Progress (work has started)
 *   SCHED   – Scheduled (approved and assigned a schedule slot)
 *   WMATL   – Waiting for Materials (approved but blocked on parts/materials)
 *   CHKCOMP – Check Completion (pending final inspection before closing)
 *   COMP    – Completed (work finished, awaiting close)
 *   CLOSE   – Closed (fully processed and closed)
 */
export const WO_STATUS = ["WAPPR", "APPR", "INPRG", "SCHED", "WMATL", "CHKCOMP", "COMP", "CLOSE"] as const;

/**
 * Discipline (team) codes at BD POC.
 *   MECH  – Mechanical team
 *   E&I   – Electrical & Instrumentation team
 *   PROD  – Production / Operations team
 *   RES   – Rotating Equipment / Reliability team
 */
export const WO_DISCIPLINE = ["MECH", "E&I", "PROD", "RES"] as const;

/**
 * Work type codes.
 *   PM      – Preventive (Planned) Maintenance — scheduled recurring tasks
 *   CM      – Corrective Maintenance — reactive repairs after a failure
 *   General – General / ad-hoc work orders not classified as PM or CM
 *   PdM     – Predictive Maintenance — condition-based inspections
 *   Routine – Routine operational checks or housekeeping tasks
 */
export const WO_WORKTYPE = ["PM", "CM", "General", "PdM", "Routine"] as const;

/**
 * Work Order priority levels (numeric 1–4).
 *   1 – Low
 *   2 – Medium
 *   3 – High
 *   4 – Urgent (highest)
 */
export const WO_PRIORITY = ["1", "2", "3", "4"] as const;

/** "Functional Failure?" flag on a WO (custom field funcfailure). Often left blank = not assessed. */
export const WO_FUNC_FAILURE = ["Y", "N"] as const;

/**
 * Known Maximo Purchase Order statuses.
 * CAN is intentionally excluded — tools must never filter or return CAN POs.
 */
export const PO_STATUS = ["WAPPR", "APPR", "INPRG", "WREVCC", "WTECHMGR", "CLOSE"] as const;

/** Purchase Order types. */
export const PO_TYPE = ["STD", "REL"] as const;

/**
 * Action Tracking (Oil) statuses (REP_PLUSGACT). CAN is intentionally omitted.
 *   WAPPR      – Waiting on approval
 *   INPROGRESS – PIC in progress
 *   ACTTLRET   – Returned by team lead to the PIC
 *   ACTWCLOSE  – Agreed, waiting for close-out
 *   CLOSE      – Closed
 */
export const ACT_STATUS = ["WAPPR", "INPROGRESS", "ACTTLRET", "ACTWCLOSE", "CLOSE"] as const;
/** Action statuses counted as still open. */
export const ACT_OPEN_STATUS = ["WAPPR", "INPROGRESS", "ACTTLRET", "ACTWCLOSE"] as const;

/**
 * Investigation (Oil) statuses (REP_PLUSGINV). CANCELED is intentionally omitted.
 *   NEW      – New
 *   RIRTLEAD – Review investigation results (team lead)
 *   WRTL    – Final review / approval of technical report
 *   WCLOSED – Waiting closed
 *   CLOSED  – Closed
 */
export const INV_STATUS = ["NEW", "RIRTLEAD", "WRTL", "WCLOSED", "CLOSED"] as const;

/** Readable labels for action statuses (Maximo's own descriptions are cryptic, e.g. "Change Action tracking status to ACTTLRET"). */
export const ACT_STATUS_LABEL: Record<string, string> = {
  WAPPR: "Waiting approval",
  INPROGRESS: "PIC in progress",
  ACTTLRET: "Returned to PIC by team lead",
  ACTWCLOSE: "Agreed, waiting for close-out",
  CLOSE: "Closed",
};

/** Readable labels for investigation statuses. */
export const INV_STATUS_LABEL: Record<string, string> = {
  NEW: "New",
  RIRTLEAD: "Review investigation results",
  WRTL: "Final review / approval of technical report",
  WCLOSED: "Waiting closed",
  CLOSED: "Closed",
};

/**
 * Purchase Requisition (PR, object structure MXAPIPR) statuses — the BDPOC synonyms of the
 * PRSTATUS domain. CAN is intentionally omitted. TBPROCEED ("To be proceeded on another PR",
 * internally a CAN synonym) IS kept: users need to see that the request was handled on
 * another PR / PO, and its last workflow memo says which one.
 */
export const PR_STATUS = [
  "WAPPR", "WPTLRV", "WMTNSRV", "WOSPRLM", "WOFPRSPV", "WOFPRMC", "WOFPROIM",
  "WAPPRCA", "WAPPRTGD", "WAPPRGD", "WAPPRDGD", "WPRPVN", "WPRPAC",
  "RTNSPV", "RTNMC", "RTNOIM", "RTNPRLM", "RTNPRLDM", "RTNPRCA", "RTNPRTGD", "RTNPRGD", "RTNPRDGD", "RTNPVN", "RTNPAC", "RTNCC",
  "PRAPPRLGM", "OFPRAPPR", "PVNAPPR", "PACAPPR", "PRAPPRGD", "APPR", "WPURCHASE",
  "TBPROCEED", "CLOSE",
] as const;

/** Readable groups of PR statuses (a workflow has many steps; users think in these stages). */
export const PR_STATUS_GROUPS = {
  pendingApproval: ["WAPPR", "WPTLRV", "WMTNSRV", "WOSPRLM", "WOFPRSPV", "WOFPRMC", "WOFPROIM", "WAPPRCA", "WAPPRTGD", "WAPPRGD", "WAPPRDGD", "WPRPVN", "WPRPAC"],
  returned: ["RTNSPV", "RTNMC", "RTNOIM", "RTNPRLM", "RTNPRLDM", "RTNPRCA", "RTNPRTGD", "RTNPRGD", "RTNPRDGD", "RTNPVN", "RTNPAC", "RTNCC"],
  approved: ["PRAPPRLGM", "OFPRAPPR", "PVNAPPR", "PACAPPR", "PRAPPRGD", "APPR", "WPURCHASE"],
  transferred: ["TBPROCEED"],
  closed: ["CLOSE"],
} as const satisfies Record<string, readonly (typeof PR_STATUS)[number][]>;
export type PrStatusGroup = keyof typeof PR_STATUS_GROUPS;
export const PR_STATUS_GROUP_KEYS = Object.keys(PR_STATUS_GROUPS) as [PrStatusGroup, ...PrStatusGroup[]];
/** Statuses of PRs still being worked on (not CLOSE, not TBPROCEED). */
export const PR_OPEN_STATUS = [...PR_STATUS_GROUPS.pendingApproval, ...PR_STATUS_GROUPS.returned, ...PR_STATUS_GROUPS.approved];

/** PR types (custom field pr3). */
export const PR_TYPE = ["MSR", "SOR", "COR"] as const;
export const PR_TYPE_LABEL: Record<string, string> = {
  MSR: "Material Service Request",
  SOR: "Small Order Request",
  COR: "Call Out Request",
};

/** PR status descriptions (PRSTATUS domain synonyms). */
export const PR_STATUS_LABEL: Record<string, string> = {
  WAPPR: "Waiting on approval",
  WPTLRV: "Waiting for Team Leader to review and approve",
  WMTNSRV: "Waiting for Maintenance Superintendent to review and approve",
  WOSPRLM: "Waiting for Line Manager to review and approve",
  WOFPRSPV: "Waiting for Off-Shore Supervisor to review and approve",
  WOFPRMC: "Waiting for Off-Shore Material Controller to review and approve",
  WOFPROIM: "Waiting for OIM/DOIM to review and approve",
  WAPPRCA: "Waiting for Chief Accountant to review and approve",
  WAPPRTGD: "Waiting for Technical GD to review and approve",
  WAPPRGD: "Waiting for General Director to review and approve",
  WAPPRDGD: "Waiting for Deputy General Director to review and approve",
  WPRPVN: "Waiting for PVN to review and approve",
  WPRPAC: "Waiting for BDPOC PAC to review and approve",
  RTNSPV: "Returned by Supervisor for editing",
  RTNMC: "Returned by Material Control for editing",
  RTNOIM: "Returned by OIM for editing",
  RTNPRLM: "Returned by Line Manager for editing",
  RTNPRLDM: "Returned by Line Deputy Manager for editing",
  RTNPRCA: "Returned by Chief Accountant for editing",
  RTNPRTGD: "Returned by Technical GD for editing",
  RTNPRGD: "Returned by General Director for editing",
  RTNPRDGD: "Returned by Deputy GD for editing",
  RTNPVN: "Returned by PVN for editing",
  RTNPAC: "Returned by PAC for editing",
  RTNCC: "Returned by C&C for editing",
  PRAPPRLGM: "Approved by Line Manager",
  OFPRAPPR: "Off-Shore MSR approved",
  PVNAPPR: "Approved by PVN",
  PACAPPR: "Approved by PAC",
  PRAPPRGD: "Approved by General Director",
  APPR: "Approved",
  WPURCHASE: "Approved, waiting for purchase",
  TBPROCEED: "To be proceeded on another PR / PO",
  CLOSE: "Closed",
};
