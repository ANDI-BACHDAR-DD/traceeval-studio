import { writeFileSync } from "node:fs";
import { inputSchema, TOOL_NAMES, TOOLS } from "../src/lib/mcp/tools";

// Writes the migration that stores the built-in tools. Before it runs in production, edit src/lib/mcp/tools.ts and run
// `npm run tools:sql`. Afterwards, a change needs a new migration.
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const rows = TOOL_NAMES.map((name) => {
  const tool = TOOLS[name];
  return `  (${[text(tool.server), text(name), text(tool.risk), text(tool.description), `${text(JSON.stringify(inputSchema(name)))}`].join(", ")}, true)`;
});
writeFileSync(new URL("../supabase/migrations/0003_builtin_tools.sql", import.meta.url), `-- The built-in tools, written by scripts/builtin-tools.ts from src/lib/mcp/tools.ts. Do not edit by hand.
insert into traceeval.mcp_tools (server_name, tool_name, risk_level, description, input_schema, is_builtin) values
${rows.join(",\n")};
`);
