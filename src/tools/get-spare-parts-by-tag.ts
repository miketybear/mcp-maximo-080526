import { maximoClient } from "../maximo-client.js";
import { GetSparePartsByTagInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Spare parts registered on the asset(s) installed at a tag. */
export const getSparePartsByTag = defineTool({
  name: "get_spare_parts_by_tag",
  description:
    "List the spare parts registered in Maximo for one or more equipment tags (Spare Parts tab of the asset installed at the tag): " +
    "item number, item description, quantity, issue unit, remarks. " +
    "Use for 'danh sách spare parts của HT-P-8010A', 'which spares does this pump have?', 'compare the spares of pumps A and B'. " +
    "This is the REGISTERED list, not consumption or stock: for materials actually used on a tag call analyze_work_orders_history_by_tag; " +
    "for materials planned on one WO call get_work_order with includeMaterial. It does not return stock balances. " +
    "Result: tags[], one per requested tag, each with assets[] (normally one) and their spareParts[]. " +
    "Large equipment can have more than 1000 parts: sparePartCount is the full count, statusCounts the count by item status (before filters), " +
    "matchCount the count after filters. When totalPages is above 1 do NOT page through everything: give the totals and offer to filter with search " +
    "(e.g. 'filter', 'gasket'), and always say that the list shown is partial. quantity 0 = registered without a quantity, not out of stock. " +
    "Warn about parts with itemStatus OBSOLETE or PENDOBS. To compare tags, pass them together with differencesOnly=true. " +
    "note explains an empty result (no asset at the tag, or no spare part registered, or nothing matches the filters): if nothing is registered report it as 'not registered in Maximo', " +
    "never as 'this equipment has no spare parts', and offer the usage history instead. " +
    "Only the tag itself is searched: parts can be registered on sub-equipment or on another tag of the same train " +
    "(e.g. the diesel engine HT-DE-8010A of pump HT-P-8010A) — find those tags with get_location_children / search_locations and call again. " +
    "Highlight tags that have a `critical` field: bold tag + the label as returned (🔴 SCE, 🟡 PCE).",
  inputSchema: GetSparePartsByTagInputSchema,
  errorLabel: "Error fetching spare parts",
  run: (args) => maximoClient.getSparePartsByTag(args),
});
