// ─────────────────────────────────────────────────
// Procurement numbers quoted in Work Order logs and descriptions
// ─────────────────────────────────────────────────

/** Normalised WORKLOG entry (plain text, as returned by get_work_order). */
export interface WorkLogEntry {
  createdate?: string;
  createby?: string;
  logtype?: string;
  summary?: string;
  details?: string;
}

/**
 * PR       – PR key, e.g. H13108685 (onshore) / P13105264 (offshore)
 * MSR/SOR/COR – PR form number, e.g. MSR-26-03-015
 * PO       – PO key, e.g. H13111319
 * CONTRACT – PO / contract form number, e.g. BD-OPS-2026-058A
 * UNKNOWN  – key in the PR / PO number range, but the log does not say which one it is
 */
export type ProcurementRefType = "PR" | "MSR" | "SOR" | "COR" | "PO" | "CONTRACT" | "UNKNOWN";

export interface ProcurementRef {
  type: ProcurementRefType;
  number: string;
  /** Where it is written: work log and / or the WO description (short + long). */
  sources: ("log" | "description")[];
  /** Number of log entries quoting it (0 = description only). */
  logMentions: number;
  /** Newest log entry quoting it. */
  lastMentioned?: string;
  by?: string;
  /** Text around the number in that entry, else in the description (may say "not purchased under …"). */
  context: string;
}

interface Match { type: ProcurementRefType; number: string; index: number; length: number }

/** Label in front of a key. WO / SR / TR / PM labels are recognised so that their numbers are skipped. */
const LABEL = /\b(PR|MSR|SOR|COR|PO|WO|SR|TR|PM|purchase requisition|purchase order|work order)s?\b/gi;
const LABEL_TYPE: Record<string, "PR" | "PO"> = {
  PR: "PR", MSR: "PR", SOR: "PR", COR: "PR", "PURCHASE REQUISITION": "PR",
  PO: "PO", "PURCHASE ORDER": "PO",
};
/** PR / PO numbers are 131xxxxx and 132xxxxx. Others are WOs, even when mistyped as "PO.P13451933". */
const PROCUREMENT_RANGE = /^[A-Z]13[12]/;
/** Longest text allowed between a label and its key ("PR Off: P13104990"). */
const LABEL_MAX_GAP = 20;

/**
 * PR, PO and WO keys share one format AND overlap (H13108685 is a PR, a PO and a WO), so
 * looking a key up cannot tell its type: only the label written in the log can.
 */
function findKeys(text: string): Match[] {
  const found: Match[] = [];
  let prevEnd = 0;
  let prevType: ProcurementRefType | "OTHER" | undefined;
  for (const m of text.matchAll(/\b[A-Z]\d{8}\b/gi)) {
    const between = text.slice(prevEnd, m.index);
    const label = [...between.matchAll(LABEL)].at(-1);
    const rawGap = label && between.slice(label.index + label[0].length);
    // Rich text leaves stray spaces / line breaks inside a sentence: ignore them after "PR:" / "PR#".
    const gap = rawGap && /[:#]\s*$/.test(rawGap) ? rawGap.replace(/\s+/g, " ") : rawGap?.replace(/[^\S\n]+/g, " ");
    const number = m[0].toUpperCase();

    let type: ProcurementRefType | "OTHER";
    if (label && gap !== undefined && gap.length <= LABEL_MAX_GAP && !/[\d\n]/.test(gap)) {
      type = LABEL_TYPE[label[1].toUpperCase()] ?? "OTHER";
    } else if (prevType && /^\s*(?:[,;&/+]|and|và)\s*$/i.test(between)) {
      type = prevType; // "PR: H13108685, H13108936"
    } else {
      type = "UNKNOWN";
    }
    if (!PROCUREMENT_RANGE.test(number)) type = "OTHER";
    if (type !== "OTHER") found.push({ type, number, index: m.index, length: m[0].length });
    prevEnd = m.index + m[0].length;
    prevType = type;
  }
  return found;
}

/** BD-OPS-2026-058A, BD-LOG-2024-099/2026-03-WO#33, BD-HSE-2024-115B/WO-24, ADM-2025-054, BD1-DC-050. */
const CONTRACT_FORM =
  /\b(?:(?:BD-[A-Z]+\d?|OPS|ADM|HSE|LOG|SSF)-\d{4}-\d{3}[A-Z]?(?:\/(?:\d{2,4}-\d{2,4}-)?WO?[#-]?\d+)?|BD\d-DC-\d{3})\b/gi;

function findFormNumbers(text: string): Match[] {
  const found: Match[] = [];
  const add = (m: RegExpExecArray, type: ProcurementRefType, number: string) =>
    found.push({ type, number: number.toUpperCase(), index: m.index, length: m[0].length });

  for (const m of text.matchAll(/\b(MSR|SOR|COR)[\s#:-]{0,3}(\d{2}-\d{2}-\d{3}[A-Z]?)\b/gi)) {
    add(m, m[1].toUpperCase() as ProcurementRefType, `${m[1]}-${m[2]}`);
  }
  for (const m of text.matchAll(CONTRACT_FORM)) {
    // Every OPS form number starts with "BD-", but people often drop it. Others stay as written: ADM-2025-054 is a real one.
    add(m, "CONTRACT", m[0].replace(/^OPS-/i, "BD-OPS-"));
  }
  // "PO 2023-110A", "PO-2026-034": department not written, so keep the number as it is.
  for (const m of text.matchAll(/\bPO[\s#:-]{0,3}(\d{4}-\d{3}[A-Z]?)\b/gi)) add(m, "CONTRACT", m[1]);
  return found;
}

const squash = (s: string) => s.replace(/\s+/g, "");

/** Summary + details; the summary is often a copy of the details cut at 100 characters, then dropped. */
function entryText({ summary = "", details = "" }: WorkLogEntry): string {
  return squash(details).includes(squash(summary)) ? details : `${summary}\n${details}`;
}

function contextOf(text: string, { index, length }: Match): string {
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, index + length + 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

/**
 * PR / MSR, PO and contract numbers quoted in the logs (newest entry first), then in the
 * WO description (plain text), one row per number.
 */
export function extractProcurementRefs(logs: WorkLogEntry[], description = ""): ProcurementRef[] {
  const refs = new Map<string, ProcurementRef>();
  const texts = [
    ...logs.map((log) => ({ source: "log" as const, text: entryText(log), log })),
    { source: "description" as const, text: description, log: undefined },
  ];
  for (const { source, text, log } of texts) {
    const inLog = source === "log" ? 1 : 0;
    const seen = new Set<string>();
    for (const m of [...findKeys(text), ...findFormNumbers(text)].sort((a, b) => a.index - b.index)) {
      const id = `${m.type}:${m.number}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const known = refs.get(id);
      if (known) {
        known.logMentions += inLog;
        if (!known.sources.includes(source)) known.sources.push(source);
      } else {
        refs.set(id, {
          type: m.type, number: m.number, sources: [source], logMentions: inLog,
          lastMentioned: log?.createdate, by: log?.createby, context: contextOf(text, m),
        });
      }
    }
  }
  // An unlabelled key is settled when another mention says what it is.
  const labelled = new Set([...refs.values()].filter((r) => r.type !== "UNKNOWN").map((r) => r.number));
  return [...refs.values()].filter((r) => r.type !== "UNKNOWN" || !labelled.has(r.number));
}
