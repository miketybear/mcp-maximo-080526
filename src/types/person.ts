import { z } from "zod";

/** PERSON.DEPARTMENT values. */
export const PERSON_DEPARTMENTS = ["ADM", "BOD", "C&C", "D&C", "F&A", "HSE", "LOGS", "OPS", "PROJ", "SSF"] as const;
/** PERSON.CT_DISCIPLINE values in use. */
export const PERSON_DISCIPLINES = ["PROD", "E&I", "MECH", "DECK", "RES", "DNC", "SUPP"] as const;

/** Zod shape for the search_person tool input. */
export const SearchPersonInputSchema = {
  personids: z.array(z.string()).min(1).max(50).optional()
    .describe("One or more exact Maximo person codes (case-insensitive), e.g. ['NHATNH'] or ['CUONGLV','THUYLT']. Use it to turn codes found in other tools into names: pass all codes in ONE call. Matches people of any status unless status is given."),
  name: z.string().optional()
    .describe("Full or partial name, in any word order, with or without Vietnamese accents, e.g. 'Nguyen Van A' or 'Cuong'."),
  title: z.string().optional().describe("Partial job title in English, e.g. 'Production Supervisor', 'Mechanical'."),
  department: z.enum(PERSON_DEPARTMENTS).optional()
    .describe("Department code: ADM = Administration & HR, BOD = Board of Directors, C&C = Commercial & Contract, D&C = Drilling, F&A = Finance & Accounting, HSE = Health Safety Environment, LOGS = Logistics, OPS = Operations, PROJ = Project, SSF = Sub Surface."),
  discipline: z.enum(PERSON_DISCIPLINES).optional()
    .describe("Discipline code. Blank for more than half of the people, so prefer title or department to list everyone in a team."),
  supervisor: z.string().optional().describe("Person code of the supervisor: returns the direct reports of that person, e.g. 'NHATNH'."),
  status: z.enum(["ACTIVE", "INACTIVE", "LEFT", "ALL"]).optional()
    .describe("Person status. Default ACTIVE (ALL when personids is given). LEFT = has left the company."),
  limit: z.number().int().min(1).max(50).default(20).describe("Maximum number of records to return (1–50, default 20)."),
  pageno: z.number().int().min(1).optional().describe("Page number to retrieve (default 1). Use responseInfo.totalPages from a previous response to know how many pages exist."),
} as const;

export type SearchPersonInput = z.infer<z.ZodObject<typeof SearchPersonInputSchema>>;
