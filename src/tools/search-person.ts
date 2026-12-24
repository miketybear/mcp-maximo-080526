import { maximoClient } from "../maximo-client.js";
import { SearchPersonInputSchema } from "../types/index.js";
import { defineTool } from "./define-tool.js";

/** Look up people by code, name, title, department or supervisor; returns work-related fields only. */
export const searchPerson = defineTool({
  name: "search_person",
  description:
    "Look up people (employees / users) in Maximo by person code, name, job title, department, discipline or supervisor. " +
    "Returns personid, name, title, department, discipline, workLocation (ON-SHORE / OFF-SHORE, returned but not filterable), status, work e-mail, supervisor and workflow delegate. " +
    "Use it in two directions: (1) code → person: other tools return codes only (techpic, purchaseagent, requestedBy, custodian, PIC, supervisor...), " +
    "call this tool with personids to show who they are; " +
    "(2) name → code: when the user gives a person's name, find the personid first, then pass it to the tool that filters by code " +
    "(e.g. techpic in search_purchase_orders, requestedBy in search_purchase_requisitions, pic in search_action_tracking). " +
    "If several people match a name, show them and ask which one. " +
    "Example questions: 'CUONGLV là ai?', 'Mã Maximo của anh Nhật là gì?', 'Ai là Production Supervisor?', 'Phòng HSE có những ai?', 'Ai báo cáo cho NHATNH?'. " +
    "Some codes are shared positions, not one person (e.g. OIM, ENISUP, FIELDPRODSUP): their name is the position. notFound lists codes without a person record. " +
    "Do NOT use it for vendors or companies (use search_vendor). Private data (birth date, address, phone, gender) is not available. " +
    "Pagination: The response includes responseInfo with totalCount, totalPages, and pagenum. " +
    "To fetch another page, call again with the same filters and set pageno to the desired page number.",
  inputSchema: SearchPersonInputSchema,
  errorLabel: "Error searching people",
  run: (args) => maximoClient.searchPeople(args),
});
