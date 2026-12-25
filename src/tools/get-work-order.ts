import { z } from "zod";
import { maximoClient } from "../maximo-client.js";
import { defineTool } from "./define-tool.js";

export const getWorkOrder = defineTool({
  name: "get_work_order",
  description:
    "Fetch detailed information for a specific Maximo Work Order by its wonum (WONUM). " +
    "Do not use for Purchase Orders (POs), which use ponum (PONUM). " +
    "Many PM WOs cover several equipment tags: their own `location` is only a group (e.g. HT-AHW) or empty, " +
    "and the real tags are in the Multi Assets list — set includeMultiAsset=true when the user asks which tags/equipment a WO covers. " +
    "funcfailure = Functional Failure flag (Y / N); missing = not assessed. " +
    "Work log: the response always has workLogCount and latestWorkLog (newest entry: createdate, createby, logtype, " +
    "summary, details as plain text) — mention it when relevant (e.g. latest field update / progress). " +
    "Set includeWorkLog=true ONLY when the user asks for the work log / log history / all updates of the WO; " +
    "workLog then lists every entry, newest first. " +
    "WMATL (waiting for materials) WOs only: procurementRefs lists the PR / MSR, PO and contract numbers quoted in ALL log entries " +
    "(even when includeWorkLog is not set) and in the WO description. sources says where: log and/or description; " +
    "numbers from the log come first, newest first. The description is also updated over time, so a number found only there may be the latest: check the dates in context. Always report them to the user. type: PR = PR number, " +
    "MSR / SOR / COR = PR form number, PO = PO number, CONTRACT = PO / contract form number (e.g. BD-OPS-2026-058A), " +
    "UNKNOWN = the log does not say whether it is a PR or a PO. Read context before concluding: the log may say the item was NOT bought " +
    "under that number. An empty list means that no number is written there, not that nothing was ordered. " +
    "For the current status or delivery date, look the number up with get_purchase_requisition / get_purchase_order " +
    "(search_purchase_orders with formno for a CONTRACT number). " +
    "Note: Always summarize data from the description_longdescription field before presenting/outputting it to the user.",
  inputSchema: {
    wonum: z.string().describe("The exact Work Order number"),
    includeLabor: z.boolean().optional().describe("Set to true to include labor or craft details"),
    includeMaterial: z.boolean().optional().describe("Set to true to include materials or spare parts details"),
    includeTasks: z.boolean().optional().describe("Set to true to include Work order Tasks details"),
    includeMultiAsset: z.boolean().optional().describe(
      "Set to true to include the Multi Assets, Locations and CIs list (multiassetlocci): one row per tag with " +
      "location, description, assetnum, isprimary, progress and `critical` (SCE/PCE label, only for critical tags)",
    ),
    includeWorkLog: z.boolean().optional().describe(
      "Set to true only when the user asks for the full work log / all log entries. " +
      "Otherwise leave it out: only the latest entry (latestWorkLog) is returned",
    ),
  },
  errorLabel: "Error fetching work order",
  async run({ wonum, includeLabor, includeMaterial, includeTasks, includeMultiAsset, includeWorkLog }) {
    const results = await maximoClient.getWorkOrder(wonum, includeLabor, includeMaterial, includeTasks, includeMultiAsset, includeWorkLog);
    // oslc.where returns a collection even for one record — unwrap it.
    return results.member?.[0] ?? results;
  },
});
