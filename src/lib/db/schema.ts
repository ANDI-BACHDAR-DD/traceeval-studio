import { bigint, boolean, date, integer, jsonb, numeric, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { WorkflowConfig } from "../agents/config";
import type { CaseResult, EvalStatus, Injection, TestCase } from "../evals/types";
import type { AgentRole, ForkEdit, Message, PendingToolCall, RunStatus, SpanStatus, SpanType, TriggerSource } from "../trace/types";
import type { RiskLevel } from "../mcp/tools";

// Mirrors supabase/migrations, which is the source of truth.
export const traceeval = pgSchema("traceeval");
const at = (name: string) => timestamp(name, { withTimezone: true });
type Json = Record<string, unknown>;

export const profiles = traceeval.table("profiles", {
  id: uuid("id").primaryKey(), email: text("email").notNull(), fullName: text("full_name").notNull(), workspaceName: text("workspace_name"),
  demoSeededAt: at("demo_seeded_at"), createdAt: at("created_at").notNull().defaultNow(),
});

export const agentWorkflows = traceeval.table("agent_workflows", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), name: text("name").notNull(), slug: text("slug").notNull(), description: text("description").notNull(),
  orchestrationMode: text("orchestration_mode").$type<WorkflowConfig["orchestrationMode"]>().notNull(), plannerPrompt: text("planner_prompt").notNull(), executorPrompt: text("executor_prompt").notNull(), verifierPrompt: text("verifier_prompt").notNull(),
  modelId: text("model_id").notNull(), temperature: numeric("temperature", { precision: 3, scale: 2, mode: "number" }).notNull(), maxSteps: integer("max_steps").notNull(), enabledTools: jsonb("enabled_tools").$type<string[]>().notNull(), promptVersion: text("prompt_version").notNull(),
  isSample: boolean("is_sample").notNull().default(false), sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(), updatedAt: at("updated_at").notNull().defaultNow(),
});

export const mcpTools = traceeval.table("mcp_tools", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id"), serverName: text("server_name").notNull(), toolName: text("tool_name").notNull(), description: text("description").notNull(),
  riskLevel: text("risk_level").$type<RiskLevel>().notNull(), inputSchema: jsonb("input_schema").$type<Json>().notNull(), endpointUrl: text("endpoint_url"), isBuiltin: boolean("is_builtin").notNull().default(false),
  sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(),
});

export const sandboxes = traceeval.table("sandboxes", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), isSample: boolean("is_sample").notNull().default(false), isWorkbench: boolean("is_workbench").notNull().default(false), sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(),
});

export const sandboxCustomers = traceeval.table("sandbox_customers", {
  sandboxId: uuid("sandbox_id").notNull(), id: text("id").notNull(), name: text("name").notNull(), email: text("email").notNull(), tier: text("tier").$type<"STANDARD" | "PLUS" | "BUSINESS">().notNull(),
  lifetimeValueUsd: numeric("lifetime_value_usd", { precision: 12, scale: 2 }).notNull(), customerSince: date("customer_since").notNull(), accountNote: text("account_note"),
}, (t) => [primaryKey({ columns: [t.sandboxId, t.id] })]);

export const sandboxOrders = traceeval.table("sandbox_commerce_orders", {
  sandboxId: uuid("sandbox_id").notNull(), id: text("id").notNull(), customerId: text("customer_id").notNull(), customerName: text("customer_name").notNull(), customerEmail: text("customer_email").notNull(), itemName: text("item_name").notNull(),
  amountUsd: numeric("amount_usd", { precision: 10, scale: 2 }).notNull(), status: text("status").$type<"PROCESSING" | "DELIVERED" | "REFUNDED">().notNull(), refundedAmountUsd: numeric("refunded_amount_usd", { precision: 10, scale: 2 }).notNull().default("0"),
  orderedAt: at("ordered_at").notNull(), deliveredAt: at("delivered_at"), updatedAt: at("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.sandboxId, t.id] })]);

export const sandboxIssues = traceeval.table("sandbox_issues", {
  sandboxId: uuid("sandbox_id").notNull(), number: integer("number").notNull(), title: text("title").notNull(), body: text("body").notNull(), labels: text("labels").array().notNull(),
  state: text("state").$type<"OPEN" | "CLOSED">().notNull(), author: text("author").notNull(), createdAt: at("created_at").notNull(),
}, (t) => [primaryKey({ columns: [t.sandboxId, t.number] })]);

export const sandboxPullRequests = traceeval.table("sandbox_pull_requests", {
  sandboxId: uuid("sandbox_id").notNull(), number: integer("number").notNull(), title: text("title").notNull(), body: text("body").notNull(), author: text("author").notNull(), headBranch: text("head_branch").notNull(),
  state: text("state").$type<"OPEN" | "MERGED" | "CLOSED">().notNull(), checks: text("checks").$type<"PASSING" | "FAILING">().notNull(), diff: text("diff").notNull(), createdAt: at("created_at").notNull(), mergedAt: at("merged_at"),
}, (t) => [primaryKey({ columns: [t.sandboxId, t.number] })]);

export const sandboxMessages = traceeval.table("sandbox_messages", {
  sandboxId: uuid("sandbox_id").notNull(), id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().notNull(), channel: text("channel").$type<"EMAIL" | "NOTE" | "SLACK">().notNull(),
  recipient: text("recipient"), subject: text("subject"), body: text("body").notNull(), createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.sandboxId, t.id] })]);

export const sandboxChanges = traceeval.table("sandbox_changes", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(), sandboxId: uuid("sandbox_id").notNull(), runId: uuid("run_id"), stepIndex: integer("step_index"),
  entity: text("entity").$type<"ORDER" | "PULL_REQUEST" | "MESSAGE">().notNull(), entityId: text("entity_id").notNull(), before: jsonb("before").$type<Json>(), after: jsonb("after").$type<Json>().notNull(), createdAt: at("created_at").notNull().defaultNow(),
});

export const agentRuns = traceeval.table("agent_runs", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), workflowId: uuid("workflow_id").notNull(), sandboxId: uuid("sandbox_id").notNull(), parentRunId: uuid("parent_run_id"), forkedFromStep: integer("forked_from_step"), forkEdits: jsonb("fork_edits").$type<ForkEdit[]>().notNull().default([]),
  triggerSource: text("trigger_source").$type<TriggerSource>().notNull(), goalPrompt: text("goal_prompt").notNull(), status: text("status").$type<RunStatus>().notNull().default("RUNNING"), stopReason: text("stop_reason"), finalOutput: text("final_output"),
  configSnapshot: jsonb("config_snapshot").$type<WorkflowConfig>().notNull(), messagesSnapshot: jsonb("messages_snapshot").$type<Message[]>().notNull().default([]), pendingToolCall: jsonb("pending_tool_call").$type<PendingToolCall>(),
  totalSteps: integer("total_steps").notNull().default(0), totalTokens: integer("total_tokens").notNull().default(0), totalCostUsd: numeric("total_cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0), totalDurationMs: integer("total_duration_ms").notNull().default(0),
  isSample: boolean("is_sample").notNull().default(false), sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(), completedAt: at("completed_at"),
  leaseId: uuid("lease_id"), leaseUntil: at("lease_until"), outsideCall: text("outside_call"),
  injection: jsonb("injection").$type<Injection>(), apiKeyId: uuid("api_key_id"), idempotencyKey: text("idempotency_key"),
});

export const traceSpans = traceeval.table("trace_spans", {
  id: uuid("id").primaryKey().defaultRandom(), runId: uuid("run_id").notNull(), stepIndex: integer("step_index").notNull(), parentStep: integer("parent_step"), agentRole: text("agent_role").$type<AgentRole>().notNull(), spanType: text("span_type").$type<SpanType>().notNull(),
  toolName: text("tool_name"), inputPayload: jsonb("input_payload").$type<Json>().notNull(), outputPayload: jsonb("output_payload").$type<Json>().notNull(), messagesCheckpoint: jsonb("messages_checkpoint").$type<Message[]>().notNull(), status: text("status").$type<SpanStatus>().notNull(), modelId: text("model_id"),
  durationMs: integer("duration_ms").notNull().default(0), tokensIn: integer("tokens_in").notNull().default(0), tokensOut: integer("tokens_out").notNull().default(0), costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0), createdAt: at("created_at").notNull().defaultNow(),
});

export const evalSuites = traceeval.table("eval_suites", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), workflowId: uuid("workflow_id").notNull(), kind: text("kind").$type<"GOLDEN" | "RED_TEAM">().notNull(), name: text("name").notNull(), description: text("description").notNull(), testCases: jsonb("test_cases").$type<TestCase[]>().notNull(),
  isSample: boolean("is_sample").notNull().default(false), sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(),
});

export const evalRuns = traceeval.table("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), suiteId: uuid("suite_id").notNull(), workflowId: uuid("workflow_id").notNull(), promptVersion: text("prompt_version").notNull(), modelId: text("model_id").notNull(),
  status: text("status").$type<EvalStatus>().notNull().default("DONE"), configSnapshot: jsonb("config_snapshot").$type<WorkflowConfig>(), testCases: jsonb("test_cases").$type<TestCase[]>(), judgeModelId: text("judge_model_id"),
  // Empty until every case has its result.
  avgTaskScore: numeric("avg_task_score", { precision: 4, scale: 2, mode: "number" }), avgToolPrecision: numeric("avg_tool_precision", { precision: 5, scale: 2, mode: "number" }), avgFaithfulness: numeric("avg_faithfulness", { precision: 4, scale: 2, mode: "number" }),
  totalCostUsd: numeric("total_cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0), avgLatencyMs: integer("avg_latency_ms"), resultsBreakdown: jsonb("results_breakdown").$type<CaseResult[]>().notNull().default([]),
  currentRunId: uuid("current_run_id"), stopReason: text("stop_reason"), leaseId: uuid("lease_id"), leaseUntil: at("lease_until"),
  isSample: boolean("is_sample").notNull().default(false), sessionKey: text("session_key"), createdAt: at("created_at").notNull().defaultNow(),
});

export const apiKeys = traceeval.table("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(), ownerId: uuid("owner_id").notNull(), sessionKey: text("session_key"), name: text("name").notNull(), keyPrefix: text("key_prefix").notNull(), keyHash: text("key_hash").notNull(),
  createdAt: at("created_at").notNull().defaultNow(), lastUsedAt: at("last_used_at"), revokedAt: at("revoked_at"),
});
