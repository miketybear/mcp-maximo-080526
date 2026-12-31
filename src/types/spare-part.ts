import { z } from "zod";

/** Zod shape for the get_spare_parts_by_tag tool input. */
export const GetSparePartsByTagInputSchema = {
  locations: z.array(z.string().trim().min(1)).min(1).max(20).describe(
    "One or more EXACT equipment tags (case-insensitive), e.g. ['HT-P-8010A'] or ['HT-P-8010A','HT-P-8010B']. " +
    "Pass all tags in ONE call. If the user gives a partial tag ('8010A') or a name, find the exact tag with search_locations first.",
  ),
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
