import { z } from "zod";

/** Zod shape for the get_spare_parts_by_tag tool input. */
export const GetSparePartsByTagInputSchema = {
  locations: z.array(z.string().trim().min(1)).min(1).max(20).describe(
    "One or more EXACT equipment tags (case-insensitive), e.g. ['HT-P-8010A'] or ['HT-P-8010A','HT-P-8010B']. " +
    "Pass all tags in ONE call. If the user gives a partial tag ('8010A') or a name, find the exact tag with search_locations first.",
  ),
  search: z.string().optional().describe(
    "Words that must all appear in the item number or item description, in any order, case-insensitive, e.g. 'filter', 'gasket 3508', '10335'. " +
    "Descriptions are in English: translate the user's words first ('lọc dầu' → 'filter oil').",
  ),
  itemStatus: z.enum(["ACTIVE", "PENDOBS", "OBSOLETE"]).optional().describe(
    "Only parts whose item has this status. OBSOLETE / PENDOBS (pending obsolete) = item being phased out. Omit for all.",
  ),
  differencesOnly: z.boolean().optional().describe(
    "Needs two or more tags. true → only parts that are not registered at all requested tags with the same quantity. Use it to compare identical equipment, e.g. pump A vs pump B.",
  ),
  limit: z.number().int().min(1).max(200).default(50).describe("Maximum number of parts returned PER ASSET and page (1–200, default 50)."),
  pageno: z.number().int().min(1).default(1).describe("Page number (default 1). Use totalPages of each asset to know how many pages exist."),
} as const;
export type GetSparePartsByTagInput = z.infer<z.ZodObject<typeof GetSparePartsByTagInputSchema>>;

/** ASSET row with its Spare Parts tab (SPAREPART) and the item master of each part. */
export const AssetSpareCollectionSchema = z.object({
  member: z.array(z.object({
    assetnum: z.string(),
    location: z.string().nullish(),
    description: z.string().nullish(),
    status: z.string().nullish(),
    sparepart: z.array(z.object({
      itemnum: z.string().nullish(),
      quantity: z.number().nullish(),
      remarks: z.string().nullish(),
      item: z.object({
        description: z.string().nullish(),
        status: z.string().nullish(),
        issueunit: z.string().nullish(),
      }).loose().nullish(),
    }).loose()).optional(),
  }).loose()),
  responseInfo: z.object({ totalCount: z.number().optional(), totalPages: z.number().optional() }).loose().optional(),
}).loose();
