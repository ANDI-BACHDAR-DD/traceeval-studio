import { writeFileSync } from "node:fs";
import postgres from "postgres";

// Copies the steps of the sample runs out of a seeded database, so the landing page can draw them without one.
//   TEST_DATABASE_URL=... npm run preview      after `npm test`, which leaves a seeded database behind
const sql = postgres(process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/traceeval_test", { max: 1 });
const rows = await sql<{ goal: string; steps: unknown[] }[]>`
  select r.goal_prompt as goal, json_agg(json_build_object('stepIndex', s.step_index, 'parentStep', s.parent_step, 'agentRole', s.agent_role, 'spanType', s.span_type, 'toolName', s.tool_name, 'status', s.status, 'durationMs', s.duration_ms) order by s.step_index) as steps
  from traceeval.agent_runs r join traceeval.trace_spans s on s.run_id = r.id
  where r.is_sample and r.owner_id = (select id from traceeval.profiles where demo_seeded_at is not null order by demo_seeded_at desc limit 1)
  group by r.id order by r.created_at`;
writeFileSync(new URL("../src/lib/demo/preview.json", import.meta.url), `${JSON.stringify(rows.map((r) => ({ goal: r.goal, steps: r.steps })))}\n`);
await sql.end();
