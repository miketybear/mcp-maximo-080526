import type { McpServer } from "@modelcontextprotocol/server";
import type { Tool } from "./define-tool.js";
import { searchWorkOrders } from "./search-work-orders.js";
import { getWorkOrder } from "./get-work-order.js";
import { analyzeWorkOrdersHistoryByTag } from "./analyze-work-orders-history-by-tag.js";
import { summarizeWorkOrdersByTag } from "./summarize-work-orders-by-tag.js";
import { getPmCoverage } from "./get-pm-coverage.js";
import { searchPurchaseOrders } from "./search-purchase-orders.js";
import { searchPurchaseOrdersByBudget } from "./search-purchase-orders-by-budget.js";
import { getPurchaseOrder } from "./get-purchase-order.js";
import { getBlanketContract } from "./get-blanket-contract.js";
import { searchPurchaseRequisitions } from "./search-purchase-requisitions.js";
import { getPurchaseRequisition } from "./get-purchase-requisition.js";
import { traceProcurementChain } from "./trace-procurement-chain.js";
import { summarizePurchaseRequisitions } from "./summarize-purchase-requisitions.js";
import { searchVendor } from "./search-vendor.js";
import { searchPerson } from "./search-person.js";
import { getBudgetCode } from "./get-budget-code.js";
import { getExchangeRate } from "./get-exchange-rate.js";
import { convertToUsd } from "./convert-to-usd.js";
import { searchLocations } from "./search-locations.js";
import { getLocationChildren } from "./get-location-children.js";
import { getLocationAncestors } from "./get-location-ancestors.js";
import { listLocationSystems } from "./list-location-systems.js";
import { getSparePartsByTag } from "./get-spare-parts-by-tag.js";
import { searchActionTracking } from "./search-action-tracking.js";
import { summarizeActionTracking } from "./summarize-action-tracking.js";
import { getActionTracking } from "./get-action-tracking.js";
import { listActionsByInvestigation } from "./list-actions-by-investigation.js";
import { searchInvestigations } from "./search-investigations.js";
import { getInvestigation } from "./get-investigation.js";

/**
 * All tools exposed by the server.
 *
 * To add a new tool: create a file in src/tools/ that exports
 * `defineTool({...})`, import it here and append it to this list.
 */
export const tools: Tool[] = [
  searchWorkOrders,
  getWorkOrder,
  analyzeWorkOrdersHistoryByTag,
  summarizeWorkOrdersByTag,
  getPmCoverage,
  searchPurchaseOrders,
  searchPurchaseOrdersByBudget,
  getPurchaseOrder,
  getBlanketContract,
  searchPurchaseRequisitions,
  getPurchaseRequisition,
  traceProcurementChain,
  summarizePurchaseRequisitions,
  searchVendor,
  searchPerson,
  getBudgetCode,
  getExchangeRate,
  convertToUsd,
  searchLocations,
  getLocationChildren,
  getLocationAncestors,
  listLocationSystems,
  getSparePartsByTag,
  searchActionTracking,
  summarizeActionTracking,
  getActionTracking,
  listActionsByInvestigation,
  searchInvestigations,
  getInvestigation,
];

export function registerAllTools(server: McpServer): void {
  for (const tool of tools) tool.register(server);
}
