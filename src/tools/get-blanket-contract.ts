import { maximoClient } from "../maximo-client.js";
import { GetBlanketContractInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Blanket / frame contract value, amount released and remaining value. */
export const getBlanketContract = defineTool({
  name: "get_blanket_contract",
  description:
    "Get a Maximo blanket / frame purchase contract (hợp đồng khung) with its total value and how much is left. " +
    "Use when the user asks for the contract value, amount used / released, remaining value or utilisation of a blanket contract " +
    "('hợp đồng khung H13103655 còn lại bao nhiêu?', 'giá trị còn lại của hợp đồng mà PO H13111477 release'). " +
    "Pass contractnum, the contract formno (e.g. BD-OPS-2024-051), or ponum of a release PO (its contractrefnum is looked up). " +
    "Figures follow Maximo's Purchase Contracts > View Release Costs dialog: contractValue (maxvol of the revision in force, 'Total Cost'), " +
    "committedCost (release POs in APPR / INPRG / CLOSE; a CLOSEd PO counts only what was received, its unreceived balance is freed), " +
    "amountReceived, amountOnOrder, uncommittedCost (releases not yet approved), remainingValue = contractValue − committedCost ('Amount Remaining'), " +
    "remainingAfterUncommitted, utilizationPct and the release POs (totalcost, receivedCost, committedCost). " +
    "exceeded: true means committed releases are above the contract value (remainingValue < 0) — always point this out. " +
    "All amounts are in the contract currency (currencycode); " +
    "POs in another currency are listed in otherCurrencyReleases and NOT subtracted. " +
    "pendingRevision appears when a newer contract revision (possibly with a new value) is not yet approved. " +
    "Cancelled contracts and POs are never counted. To only list release POs use search_purchase_orders with contractnum.",
  inputSchema: GetBlanketContractInputSchema,
  errorLabel: ({ contractnum, formno, ponum }) => `Error fetching blanket contract ${contractnum ?? formno ?? ponum ?? ""}`.trim(),
  run: (args) => maximoClient.getBlanketContract(args),
});
