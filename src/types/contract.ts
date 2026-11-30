import { z } from "zod";

// ─────────────────────────────────────────────────
// Input schema
// ─────────────────────────────────────────────────

/** Zod shape for the get_blanket_contract tool input. One of contractnum / ponum is required. */
export const GetBlanketContractInputSchema = {
  contractnum: z.string().optional().describe(
    "Blanket / frame contract number (exact), e.g. 'H13103655'. " +
    "This is the `contractrefnum` field returned by search_purchase_orders / get_purchase_order on release POs."
  ),
  formno: z.string().optional().describe(
    "Contract form / reference number (exact), e.g. 'BD-OPS-2024-051'. Users usually name a contract this way; " +
    "the tool resolves it to the contractnum."
  ),
  ponum: z.string().optional().describe(
    "A release PO number (exact), e.g. 'H13111477'. Use when the user only knows a PO: " +
    "the tool looks up the contract the PO was released against (contractrefnum)."
  ),
  includeReleases: z.boolean().default(true).describe(
    "Return the list of release POs counted in the totals (default true). Set false for totals only."
  ),
} as const;

export type GetBlanketContractInput = z.infer<z.ZodObject<typeof GetBlanketContractInputSchema>>;

// ─────────────────────────────────────────────────
// Purchase contract (MXAPIPC) schemas
// ─────────────────────────────────────────────────

/** One revision of a purchase contract (CONTRACT, MXAPIPC object structure). */
export const ContractSchema = z.object({
  contractid: z.number().optional(),
  contractnum: z.string(),
  revisionnum: z.number().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  status_description: z.string().optional(),
  contracttype: z.string().optional(),
  vendor: z.string().optional(),
  formno: z.string().optional(),
  purchaseagent: z.string().optional(),
  techpic: z.string().optional(),
  currencycode: z.string().optional(),
  maxvol: z.number().optional().describe("Maximum contract value (total value of the blanket contract)"),
  totalcost: z.number().optional().describe("Sum of contract line prices (not the contract ceiling)"),
  canexceedvolume: z.boolean().optional(),
  startdate: z.string().optional(),
  enddate: z.string().optional(),
}).loose();

export type Contract = z.infer<typeof ContractSchema>;

export const ContractCollectionSchema = z.object({
  member: z.array(ContractSchema),
}).loose();

export type ContractCollection = z.infer<typeof ContractCollectionSchema>;
