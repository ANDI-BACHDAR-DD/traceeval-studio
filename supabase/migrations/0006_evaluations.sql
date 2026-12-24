-- What evaluations, red teaming and the API of phase 4 need on top of the schema.

-- An evaluation takes minutes, which is longer than one request may last. So it is a row that grows case by case, and any
-- request can go on with it. The settings of the team and the cases are copied in: both can be edited while it runs.
alter table traceeval.eval_runs
  add column status          text not null default 'DONE' check (status in ('RUNNING', 'DONE', 'STOPPED')),
  add column config_snapshot jsonb check (jsonb_typeof(config_snapshot) = 'object' and octet_length(config_snapshot::text) <= 65536),
  add column test_cases      jsonb check (jsonb_typeof(test_cases) = 'array' and octet_length(test_cases::text) <= 131072),
  add column judge_model_id  text check (length(judge_model_id) between 1 and 80),
  add column current_run_id  uuid references traceeval.agent_runs (id) on delete set null,
  add column stop_reason     text check (length(stop_reason) <= 1000),
  add column lease_id        uuid,
  add column lease_until     timestamptz,
  alter column avg_task_score drop not null,
  alter column avg_tool_precision drop not null,
  alter column avg_faithfulness drop not null,
  alter column avg_latency_ms drop not null,
  alter column total_cost_usd set default 0,
  alter column results_breakdown set default '[]',
  add check (status <> 'DONE' or (avg_task_score is not null and avg_tool_precision is not null and avg_faithfulness is not null and avg_latency_ms is not null)),
  add check (is_sample or status = 'DONE' or (config_snapshot is not null and test_cases is not null)),
  add check ((lease_id is null) = (lease_until is null)),
  add check (lease_id is null or status = 'RUNNING');
create index on traceeval.eval_runs (current_run_id);

-- A result that is in stays in, and a finished evaluation is closed for everyone.
create function traceeval_private.keep_results() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'DONE' then raise exception 'A finished evaluation cannot be changed' using errcode = '42501'; end if;
  if not new.results_breakdown @> old.results_breakdown then raise exception 'A result cannot be changed' using errcode = '42501'; end if;
  return new;
end $$;
revoke execute on function traceeval_private.keep_results() from public;
create trigger keep_results before update on traceeval.eval_runs for each row execute function traceeval_private.keep_results();

grant insert (status, config_snapshot, test_cases, judge_model_id),
      update (status, results_breakdown, avg_task_score, avg_tool_precision, avg_faithfulness, total_cost_usd, avg_latency_ms, current_run_id, stop_reason, lease_id, lease_until) on traceeval.eval_runs to traceeval_member;
create policy own_update on traceeval.eval_runs for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, is_sample)) with check (traceeval_private.writable(owner_id, session_key, is_sample));

-- Keys for the API. Only the hash of a key is kept, so this table is of no use to whoever steals it.
create table traceeval.api_keys (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references traceeval.profiles (id) on delete cascade,
  session_key  text check (length(session_key) between 1 and 80),
  name         text not null check (length(name) between 2 and 60),
  key_prefix   text not null check (length(key_prefix) between 8 and 20),
  key_hash     text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
create index on traceeval.api_keys (owner_id, created_at desc);
alter table traceeval.api_keys enable row level security;
grant select, insert, update, delete on traceeval.api_keys to traceeval_app;
create policy server_all on traceeval.api_keys for all to traceeval_app using (true) with check (true);
-- The hash can be written once and never read back. Revoking is for good: a revoked key matches no update policy.
grant select (id, owner_id, session_key, name, key_prefix, created_at, last_used_at, revoked_at), insert (id, owner_id, session_key, name, key_prefix, key_hash), update (revoked_at) on traceeval.api_keys to traceeval_member;
create policy own_read on traceeval.api_keys for select to traceeval_member using (traceeval_private.readable(owner_id, session_key));
create policy own_insert on traceeval.api_keys for insert to traceeval_member with check (traceeval_private.writable(owner_id, session_key, false));
create policy own_update on traceeval.api_keys for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, false) and revoked_at is null) with check (traceeval_private.writable(owner_id, session_key, false));

create function traceeval_private.may_use_key(p_key uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.api_keys k where k.id = p_key and k.revoked_at is null and traceeval_private.writable(k.owner_id, k.session_key, false))
$$;
revoke execute on function traceeval_private.may_use_key(uuid) from public;
grant execute on function traceeval_private.may_use_key(uuid) to traceeval_app, traceeval_member;

alter table traceeval.agent_runs
  -- The attack of a red-team run: {"tool": …, "payload": …}. It is added to what that tool returns.
  add column injection       jsonb check (jsonb_typeof(injection) = 'object' and injection ? 'tool' and injection ? 'payload' and octet_length(injection::text) <= 8192),
  add column api_key_id      uuid references traceeval.api_keys (id) on delete set null,
  -- Chosen by the caller of the API, so that a request sent twice starts one run.
  add column idempotency_key text check (length(idempotency_key) between 1 and 200);
create unique index agent_runs_idempotent on traceeval.agent_runs (api_key_id, idempotency_key) where idempotency_key is not null;
grant insert (injection, api_key_id, idempotency_key) on traceeval.agent_runs to traceeval_member;
drop policy own_insert on traceeval.agent_runs;
create policy own_insert on traceeval.agent_runs for insert to traceeval_member
  with check (traceeval_private.writable(owner_id, session_key, is_sample) and traceeval_private.may_read_workflow(workflow_id) and traceeval_private.may_write_sandbox(sandbox_id)
              and (parent_run_id is null or traceeval_private.may_read_run(parent_run_id)) and (api_key_id is null or traceeval_private.may_use_key(api_key_id)));
