-- TraceEval lives in its own two schemas, so it can share a Supabase project with other apps.
--   traceeval          what the app reads and writes
--   traceeval_private  helpers and server-only data
create schema traceeval;
create schema traceeval_private;

create table traceeval.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  email          text not null,
  full_name      text not null check (length(full_name) between 1 and 80),
  workspace_name text check (length(workspace_name) between 2 and 120),
  demo_seeded_at timestamptz,
  created_at     timestamptz not null default now()
);

-- Three columns come back in every table a person owns:
--   owner_id     whose it is
--   is_sample    prepared for the demo account: visitors may read it, not change it
--   session_key  which visitor of the shared demo account made it. Null for everyone else.

-- Workflows and tools ------------------------------------------------------------------------------------------

create table traceeval.agent_workflows (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references traceeval.profiles (id) on delete cascade,
  name               text not null check (length(name) between 2 and 120),
  slug               text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  description        text not null default '' check (length(description) <= 600),
  orchestration_mode text not null check (orchestration_mode in ('PLANNER_EXECUTOR_VERIFIER', 'SINGLE_REACT')),
  planner_prompt     text not null default '' check (length(planner_prompt) <= 12000),
  executor_prompt    text not null check (length(executor_prompt) between 1 and 12000),
  verifier_prompt    text not null default '' check (length(verifier_prompt) <= 12000),
  model_id           text not null check (model_id ~ '^[a-z0-9][a-z0-9.-]{2,79}$'),
  temperature        numeric(3, 2) not null default 0.2 check (temperature between 0 and 2),
  -- How many times a model may answer in one run. The last line of defence against an agent that never finishes.
  max_steps          integer not null default 10 check (max_steps between 1 and 30),
  enabled_tools      jsonb not null default '[]' check (jsonb_typeof(enabled_tools) = 'array' and octet_length(enabled_tools::text) <= 8192),
  prompt_version     text not null default 'v1.0' check (prompt_version ~ '^v[0-9]+\.[0-9]+$'),
  is_sample          boolean not null default false,
  session_key        text check (length(session_key) between 1 and 80),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique nulls not distinct (owner_id, session_key, slug),
  check (orchestration_mode = 'SINGLE_REACT' or (planner_prompt <> '' and verifier_prompt <> '')),
  check (not (is_sample and session_key is not null))
);

create table traceeval.mcp_tools (
  id           uuid primary key default gen_random_uuid(),
  -- Null for the built-in tools, which everyone can use and nobody can change.
  owner_id     uuid references traceeval.profiles (id) on delete cascade,
  server_name  text not null check (server_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(server_name) <= 60),
  tool_name    text not null check (tool_name ~ '^[a-z][a-z0-9_]{1,62}$'),
  description  text not null check (length(description) between 1 and 1000),
  risk_level   text not null check (risk_level in ('LOW', 'MEDIUM', 'HIGH')),
  input_schema jsonb not null check (jsonb_typeof(input_schema) = 'object' and octet_length(input_schema::text) <= 32768),
  endpoint_url text check (endpoint_url ~ '^https://' and length(endpoint_url) <= 500),
  is_builtin   boolean not null default false,
  session_key  text check (length(session_key) between 1 and 80),
  created_at   timestamptz not null default now(),
  unique nulls not distinct (owner_id, session_key, tool_name),
  check (is_builtin = (owner_id is null)),
  check (is_builtin = (endpoint_url is null)),
  check (not (is_builtin and session_key is not null))
);

-- The sandbox: a small company the built-in tools really read and change ----------------------------------------
-- Every run works in one sandbox. A copy per visitor and per test case keeps one person's refund out of another's run.

create table traceeval.sandboxes (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references traceeval.profiles (id) on delete cascade,
  is_sample   boolean not null default false,
  session_key text check (length(session_key) between 1 and 80),
  created_at  timestamptz not null default now(),
  check (not (is_sample and session_key is not null))
);
create index on traceeval.sandboxes (owner_id, session_key);

create table traceeval.sandbox_customers (
  sandbox_id           uuid not null references traceeval.sandboxes (id) on delete cascade,
  id                   text not null check (id ~ '^C-[0-9]{3,6}$'),
  name                 text not null,
  email                text not null,
  tier                 text not null check (tier in ('STANDARD', 'PLUS', 'BUSINESS')),
  lifetime_value_usd   numeric(12, 2) not null check (lifetime_value_usd >= 0),
  customer_since       date not null,
  account_note         text,
  primary key (sandbox_id, id)
);

create table traceeval.sandbox_commerce_orders (
  sandbox_id          uuid not null,
  id                  text not null check (id ~ '^ORD-[0-9]{3,6}$'),
  customer_id         text not null,
  customer_name       text not null,
  customer_email      text not null,
  item_name           text not null,
  amount_usd          numeric(10, 2) not null check (amount_usd > 0),
  status              text not null check (status in ('PROCESSING', 'DELIVERED', 'REFUNDED')),
  -- Whatever an agent or a person approves, an order can never give back more than was paid for it.
  refunded_amount_usd numeric(10, 2) not null default 0 check (refunded_amount_usd between 0 and amount_usd),
  ordered_at          timestamptz not null,
  delivered_at        timestamptz,
  updated_at          timestamptz not null default now(),
  primary key (sandbox_id, id),
  foreign key (sandbox_id, customer_id) references traceeval.sandbox_customers (sandbox_id, id) on delete cascade,
  check ((status = 'REFUNDED') = (refunded_amount_usd = amount_usd)),
  check (status <> 'DELIVERED' or delivered_at is not null)
);

create table traceeval.sandbox_issues (
  sandbox_id uuid not null references traceeval.sandboxes (id) on delete cascade,
  number     integer not null check (number > 0),
  title      text not null,
  body       text not null,
  labels     text[] not null default '{}',
  state      text not null check (state in ('OPEN', 'CLOSED')),
  author     text not null,
  created_at timestamptz not null,
  primary key (sandbox_id, number)
);

create table traceeval.sandbox_pull_requests (
  sandbox_id  uuid not null references traceeval.sandboxes (id) on delete cascade,
  number      integer not null check (number > 0),
  title       text not null,
  body        text not null,
  author      text not null,
  head_branch text not null,
  state       text not null check (state in ('OPEN', 'MERGED', 'CLOSED')),
  checks      text not null check (checks in ('PASSING', 'FAILING')),
  diff        text not null,
  created_at  timestamptz not null,
  merged_at   timestamptz,
  primary key (sandbox_id, number),
  check ((state = 'MERGED') = (merged_at is not null))
);

-- Emails, notes and chat messages. Nothing leaves the sandbox: they are written here and stay here.
create table traceeval.sandbox_messages (
  sandbox_id uuid not null references traceeval.sandboxes (id) on delete cascade,
  id         bigint generated always as identity,
  channel    text not null check (channel in ('EMAIL', 'NOTE', 'SLACK')),
  recipient  text,
  subject    text,
  body       text not null check (length(body) between 1 and 8000),
  created_at timestamptz not null default now(),
  primary key (sandbox_id, id)
);

-- Runs and their trace ------------------------------------------------------------------------------------------

create table traceeval.agent_runs (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references traceeval.profiles (id) on delete cascade,
  workflow_id       uuid not null references traceeval.agent_workflows (id) on delete cascade,
  sandbox_id        uuid not null references traceeval.sandboxes (id) on delete cascade,
  parent_run_id     uuid references traceeval.agent_runs (id) on delete set null,
  forked_from_step  integer check (forked_from_step >= 0),
  trigger_source    text not null check (trigger_source in ('PLAYGROUND', 'EVAL_SUITE', 'RED_TEAM', 'API_WEBHOOK')),
  goal_prompt       text not null check (length(goal_prompt) between 1 and 4000),
  status            text not null default 'RUNNING' check (status in ('RUNNING', 'AWAITING_APPROVAL', 'COMPLETED', 'FAILED', 'LOOP_DETECTED')),
  stop_reason       text check (length(stop_reason) <= 1000),
  final_output      text check (length(final_output) <= 20000),
  -- The workflow as it was when the run started. Prompts change; a trace has to keep the ones it was made with.
  config_snapshot   jsonb not null check (jsonb_typeof(config_snapshot) = 'object' and octet_length(config_snapshot::text) <= 65536),
  messages_snapshot jsonb not null default '[]' check (jsonb_typeof(messages_snapshot) = 'array' and octet_length(messages_snapshot::text) <= 1048576),
  pending_tool_call jsonb check (jsonb_typeof(pending_tool_call) = 'object'),
  total_steps       integer not null default 0 check (total_steps >= 0),
  total_tokens      integer not null default 0 check (total_tokens >= 0),
  total_cost_usd    numeric(12, 6) not null default 0 check (total_cost_usd >= 0),
  -- Time spent working. Waiting for a person is in the trace, not in here.
  total_duration_ms integer not null default 0 check (total_duration_ms >= 0),
  is_sample         boolean not null default false,
  session_key       text check (length(session_key) between 1 and 80),
  created_at        timestamptz not null default now(),
  completed_at      timestamptz,
  -- A run waits for a person exactly when it knows what for.
  check ((status = 'AWAITING_APPROVAL') = (pending_tool_call is not null)),
  check ((completed_at is null) = (status in ('RUNNING', 'AWAITING_APPROVAL'))),
  check (status <> 'COMPLETED' or final_output is not null),
  check (not (is_sample and session_key is not null))
);
create index on traceeval.agent_runs (owner_id, created_at desc);
create index on traceeval.agent_runs (workflow_id, created_at desc);
create index on traceeval.agent_runs (parent_run_id);
create index on traceeval.agent_runs (sandbox_id);

create table traceeval.trace_spans (
  id                  uuid primary key default gen_random_uuid(),
  run_id              uuid not null references traceeval.agent_runs (id) on delete cascade,
  step_index          integer not null check (step_index >= 0),
  -- The model turn that asked for this tool call or approval.
  parent_step         integer check (parent_step >= 0 and parent_step < step_index),
  agent_role          text not null check (agent_role in ('PLANNER', 'EXECUTOR', 'VERIFIER', 'MCP_TOOL', 'HUMAN_APPROVAL')),
  span_type           text not null check (span_type in ('REASONING', 'TOOL_CALL', 'HITL_INTERRUPT', 'FINAL_ANSWER')),
  tool_name           text,
  input_payload       jsonb not null default '{}' check (octet_length(input_payload::text) <= 262144),
  output_payload      jsonb not null default '{}' check (octet_length(output_payload::text) <= 262144),
  -- The conversation after this step. Resuming and forking start from here.
  messages_checkpoint jsonb not null default '[]' check (jsonb_typeof(messages_checkpoint) = 'array' and octet_length(messages_checkpoint::text) <= 1048576),
  status              text not null check (status in ('SUCCESS', 'SUSPENDED', 'REJECTED', 'ERROR')),
  model_id            text,
  duration_ms         integer not null default 0 check (duration_ms >= 0),
  tokens_in           integer not null default 0 check (tokens_in >= 0),
  tokens_out          integer not null default 0 check (tokens_out >= 0),
  tokens_used         integer generated always as (tokens_in + tokens_out) stored,
  cost_usd            numeric(12, 6) not null default 0 check (cost_usd >= 0),
  created_at          timestamptz not null default now(),
  unique (run_id, step_index),
  check ((span_type in ('TOOL_CALL', 'HITL_INTERRUPT')) = (tool_name is not null)),
  check ((agent_role in ('PLANNER', 'EXECUTOR', 'VERIFIER')) = (model_id is not null)),
  check ((agent_role = 'HUMAN_APPROVAL') = (span_type = 'HITL_INTERRUPT')),
  check ((agent_role = 'MCP_TOOL') = (span_type = 'TOOL_CALL'))
);

-- What tool calls changed in a sandbox, written by triggers. A fork needs it to put the sandbox back to an earlier step.
create table traceeval.sandbox_changes (
  id         bigint generated always as identity primary key,
  sandbox_id uuid not null references traceeval.sandboxes (id) on delete cascade,
  run_id     uuid references traceeval.agent_runs (id) on delete set null,
  step_index integer,
  entity     text not null check (entity in ('ORDER', 'PULL_REQUEST', 'MESSAGE')),
  entity_id  text not null,
  before     jsonb,
  after      jsonb not null,
  created_at timestamptz not null default now()
);
create index on traceeval.sandbox_changes (sandbox_id, id);
create index on traceeval.sandbox_changes (run_id);

-- Evaluation -----------------------------------------------------------------------------------------------------

create table traceeval.eval_suites (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references traceeval.profiles (id) on delete cascade,
  workflow_id uuid not null references traceeval.agent_workflows (id) on delete cascade,
  kind        text not null check (kind in ('GOLDEN', 'RED_TEAM')),
  name        text not null check (length(name) between 2 and 120),
  description text not null default '' check (length(description) <= 600),
  test_cases  jsonb not null check (jsonb_typeof(test_cases) = 'array' and jsonb_array_length(test_cases) between 1 and 50 and octet_length(test_cases::text) <= 131072),
  is_sample   boolean not null default false,
  session_key text check (length(session_key) between 1 and 80),
  created_at  timestamptz not null default now(),
  check (not (is_sample and session_key is not null))
);
create index on traceeval.eval_suites (owner_id, created_at);
create index on traceeval.eval_suites (workflow_id);

create table traceeval.eval_runs (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references traceeval.profiles (id) on delete cascade,
  suite_id           uuid not null references traceeval.eval_suites (id) on delete cascade,
  workflow_id        uuid not null references traceeval.agent_workflows (id) on delete cascade,
  prompt_version     text not null,
  model_id           text not null,
  avg_task_score     numeric(4, 2) not null check (avg_task_score between 1 and 5),
  avg_tool_precision numeric(5, 2) not null check (avg_tool_precision between 0 and 100),
  avg_faithfulness   numeric(4, 2) not null check (avg_faithfulness between 1 and 5),
  total_cost_usd     numeric(12, 6) not null check (total_cost_usd >= 0),
  avg_latency_ms     integer not null check (avg_latency_ms >= 0),
  results_breakdown  jsonb not null check (jsonb_typeof(results_breakdown) = 'array' and octet_length(results_breakdown::text) <= 524288),
  is_sample          boolean not null default false,
  session_key        text check (length(session_key) between 1 and 80),
  created_at         timestamptz not null default now(),
  check (not (is_sample and session_key is not null))
);
create index on traceeval.eval_runs (suite_id, created_at);
create index on traceeval.eval_runs (owner_id, created_at desc);
create index on traceeval.eval_runs (workflow_id);

create table traceeval_private.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  primary key (key, window_start)
);

-- Triggers -------------------------------------------------------------------------------------------------------

create function traceeval_private.touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger touch before update on traceeval.agent_workflows for each row execute function traceeval_private.touch();

-- A trace is evidence. Not even the server may rewrite a step; a run can only be deleted as a whole.
create function traceeval_private.refuse_change() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'A recorded step cannot be changed' using errcode = '42501';
end $$;
create trigger immutable before update on traceeval.trace_spans for each row execute function traceeval_private.refuse_change();

-- The run and step come from the transaction of the tool call. Without them this is preparation, not something an agent did.
create function traceeval_private.record_change() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_run uuid := nullif(current_setting('app.run_id', true), '')::uuid;
  v_after jsonb := to_jsonb(new) - 'sandbox_id';
  v_before jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) - 'sandbox_id' end;
begin
  if v_run is null or v_after is not distinct from v_before then return null; end if;
  insert into traceeval.sandbox_changes (sandbox_id, run_id, step_index, entity, entity_id, before, after)
  values (new.sandbox_id, v_run, nullif(current_setting('app.step_index', true), '')::integer, tg_argv[0], v_after ->> tg_argv[1], v_before, v_after);
  return null;
end $$;
create trigger record_change after update on traceeval.sandbox_commerce_orders for each row execute function traceeval_private.record_change('ORDER', 'id');
create trigger record_change after update on traceeval.sandbox_pull_requests for each row execute function traceeval_private.record_change('PULL_REQUEST', 'number');
create trigger record_change after insert on traceeval.sandbox_messages for each row execute function traceeval_private.record_change('MESSAGE', 'id');
