import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";

/** `<repo>/skills`, both from src/ (tsx) and dist/ (node). */
const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));

/**
 * Skills over MCP (io.modelcontextprotocol/skills): every `skills/<name>/SKILL.md`
 * is served next to the tools. Read once at startup, so an edit needs a restart.
 *
 * Skills are an addition to the tools: a broken skill is skipped with a warning
 * (stderr) and an unreadable folder is logged, but the server still starts.
 */
const catalog = await loadSkills(SKILLS_DIR, {
  cacheHint: { ttlMs: 5 * 60 * 1000, cacheScope: "private" },
  onWarning: ({ path, message }) => console.error(`[skills] ${path}: ${message}`),
}).catch((error: unknown) => {
  console.error("[skills] Cannot load skills, serving tools only:", error);
  return undefined;
});

export const skillNames = catalog?.entries.map((skill) => String(skill.frontmatter.name)) ?? [];

/** Must run before the server connects. */
export function attachSkills(server: McpServer): void {
  catalog?.attach(server);
}
