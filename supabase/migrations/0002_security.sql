-- Access model:
--   traceeval_app     the server's login role: sign-in and the demo.
--   traceeval_member  no login. The server switches to it (SET LOCAL ROLE) for every query made for a signed-in user,
--                     and row-level security limits it to that person's own rows.
--   anon, authenticated  Supabase's browser roles get nothing here.
do $$ begin
  if not exists (select from pg_roles where rolname = 'traceeval_member') then create role traceeval_member nologin; end if;
  if not exists (select from pg_roles where rolname = 'traceeval_app') then create role traceeval_app login noinherit; end if;
end $$;
grant traceeval_member to traceeval_app;

revoke all on schema traceeval, traceeval_private from public;
grant usage on schema traceeval, traceeval_private to traceeval_app, traceeval_member;

-- Who is asking. Both settings are made by the server, inside the transaction.
create function traceeval_private.uid() returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;
create function traceeval_private.visit() returns text language sql stable set search_path = '' as $$
  select nullif(current_setting('app.session_key', true), '')
$$;

-- The two rules behind every policy. Read: your own, and in the demo account the samples and what this visitor made.
-- Write: the same, without the samples, and only with this visitor's mark on it.
create function traceeval_private.readable(p_owner uuid, p_session text) returns boolean language sql stable set search_path = '' as $$
  select p_owner = traceeval_private.uid() and (p_session is null or p_session = traceeval_private.visit())
$$;
create function traceeval_private.writable(p_owner uuid, p_session text, p_sample boolean) returns boolean language sql stable set search_path = '' as $$
  select p_owner = traceeval_private.uid() and not p_sample and p_session is not distinct from traceeval_private.visit()
$$;

-- For rows that belong to a parent. SECURITY DEFINER, so they do not run the parent's own policy again.
create function traceeval_private.may_read_run(p_run uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.agent_runs r where r.id = p_run and traceeval_private.readable(r.owner_id, r.session_key))
$$;
create function traceeval_private.may_write_run(p_run uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.agent_runs r where r.id = p_run and traceeval_private.writable(r.owner_id, r.session_key, r.is_sample))
$$;
create function traceeval_private.may_read_sandbox(p_sandbox uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.sandboxes s where s.id = p_sandbox and traceeval_private.readable(s.owner_id, s.session_key))
$$;
create function traceeval_private.may_write_sandbox(p_sandbox uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.sandboxes s where s.id = p_sandbox and traceeval_private.writable(s.owner_id, s.session_key, s.is_sample))
$$;
create function traceeval_private.may_read_workflow(p_workflow uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.agent_workflows w where w.id = p_workflow and traceeval_private.readable(w.owner_id, w.session_key))
$$;
create function traceeval_private.may_read_suite(p_suite uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.eval_suites s where s.id = p_suite and traceeval_private.readable(s.owner_id, s.session_key))
$$;
-- An outside server must not offer a tool under the name of a built-in one, or an agent would call the impostor.
create function traceeval_private.is_builtin_tool(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.mcp_tools t where t.is_builtin and t.tool_name = p_name)
$$;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'traceeval' loop
    execute format('alter table traceeval.%I enable row level security', t);
    execute format('grant select, insert, update, delete on traceeval.%I to traceeval_app', t);
    execute format('create policy server_all on traceeval.%I for all to traceeval_app using (true) with check (true)', t);
  end loop;
end $$;
alter table traceeval_private.rate_limits enable row level security;

grant select (id, email, full_name, workspace_name, created_at), update (full_name, workspace_name) on traceeval.profiles to traceeval_member;
create policy own_read on traceeval.profiles for select to traceeval_member using (id = (select traceeval_private.uid()));
-- The demo account is shared, so a visitor cannot rename it for the next one.
create policy own_update on traceeval.profiles for update to traceeval_member
  using (id = (select traceeval_private.uid()) and (select traceeval_private.visit()) is null)
  with check (id = (select traceeval_private.uid()));

-- Tables with an owner. is_sample is in no grant, so only the server can set it.
do $$ declare t text; begin
  foreach t in array array['agent_workflows', 'sandboxes', 'agent_runs', 'eval_suites', 'eval_runs'] loop
    execute format('grant select, delete on traceeval.%I to traceeval_member', t);
    execute format('create policy own_read on traceeval.%I for select to traceeval_member using (owner_id = (select traceeval_private.uid()) and (session_key is null or session_key = (select traceeval_private.visit())))', t);
    execute format('create policy own_delete on traceeval.%I for delete to traceeval_member using (traceeval_private.writable(owner_id, session_key, is_sample))', t);
  end loop;
end $$;

grant insert (id, owner_id, name, slug, description, orchestration_mode, planner_prompt, executor_prompt, verifier_prompt, model_id, temperature, max_steps, enabled_tools, prompt_version, session_key),
      update (name, description, orchestration_mode, planner_prompt, executor_prompt, verifier_prompt, model_id, temperature, max_steps, enabled_tools, prompt_version) on traceeval.agent_workflows to traceeval_member;
create policy own_insert on traceeval.agent_workflows for insert to traceeval_member with check (traceeval_private.writable(owner_id, session_key, is_sample));
create policy own_update on traceeval.agent_workflows for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, is_sample)) with check (traceeval_private.writable(owner_id, session_key, is_sample));

grant insert (id, owner_id, session_key) on traceeval.sandboxes to traceeval_member;
create policy own_insert on traceeval.sandboxes for insert to traceeval_member with check (traceeval_private.writable(owner_id, session_key, is_sample));

-- A run may use a sample workflow, but it works in a sandbox of its own.
grant insert (id, owner_id, workflow_id, sandbox_id, parent_run_id, forked_from_step, trigger_source, goal_prompt, config_snapshot, messages_snapshot, session_key),
      update (status, stop_reason, final_output, messages_snapshot, pending_tool_call, total_steps, total_tokens, total_cost_usd, total_duration_ms, completed_at) on traceeval.agent_runs to traceeval_member;
create policy own_insert on traceeval.agent_runs for insert to traceeval_member
  with check (traceeval_private.writable(owner_id, session_key, is_sample) and traceeval_private.may_read_workflow(workflow_id) and traceeval_private.may_write_sandbox(sandbox_id)
              and (parent_run_id is null or traceeval_private.may_read_run(parent_run_id)));
create policy own_update on traceeval.agent_runs for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, is_sample)) with check (traceeval_private.writable(owner_id, session_key, is_sample));

-- Steps are added, never edited, and go only with their run.
grant select, insert on traceeval.trace_spans to traceeval_member;
create policy own_read on traceeval.trace_spans for select to traceeval_member using (traceeval_private.may_read_run(run_id));
create policy own_insert on traceeval.trace_spans for insert to traceeval_member with check (traceeval_private.may_write_run(run_id));

grant insert (id, owner_id, workflow_id, kind, name, description, test_cases, session_key), update (name, description, test_cases) on traceeval.eval_suites to traceeval_member;
create policy own_insert on traceeval.eval_suites for insert to traceeval_member
  with check (traceeval_private.writable(owner_id, session_key, is_sample) and traceeval_private.may_read_workflow(workflow_id));
create policy own_update on traceeval.eval_suites for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, is_sample)) with check (traceeval_private.writable(owner_id, session_key, is_sample));

-- A score is a record of what was measured. It can be deleted, never edited.
grant insert (id, owner_id, suite_id, workflow_id, prompt_version, model_id, avg_task_score, avg_tool_precision, avg_faithfulness, total_cost_usd, avg_latency_ms, results_breakdown, session_key) on traceeval.eval_runs to traceeval_member;
create policy own_insert on traceeval.eval_runs for insert to traceeval_member
  with check (traceeval_private.writable(owner_id, session_key, is_sample) and traceeval_private.may_read_suite(suite_id) and traceeval_private.may_read_workflow(workflow_id));

-- Tools: the built-in ones are for everyone, the others for whoever registered them.
grant select, delete on traceeval.mcp_tools to traceeval_member;
grant insert (id, owner_id, server_name, tool_name, description, risk_level, input_schema, endpoint_url, session_key), update (description, risk_level, input_schema, endpoint_url) on traceeval.mcp_tools to traceeval_member;
create policy own_read on traceeval.mcp_tools for select to traceeval_member using (is_builtin or traceeval_private.readable(owner_id, session_key));
create policy own_insert on traceeval.mcp_tools for insert to traceeval_member
  with check (traceeval_private.writable(owner_id, session_key, is_builtin) and not traceeval_private.is_builtin_tool(tool_name));
create policy own_update on traceeval.mcp_tools for update to traceeval_member
  using (traceeval_private.writable(owner_id, session_key, is_builtin)) with check (traceeval_private.writable(owner_id, session_key, is_builtin));
create policy own_delete on traceeval.mcp_tools for delete to traceeval_member using (traceeval_private.writable(owner_id, session_key, is_builtin));

-- The sandbox. Its history is written by triggers, so a member can only read it.
do $$ declare t text; begin
  foreach t in array array['sandbox_customers', 'sandbox_commerce_orders', 'sandbox_issues', 'sandbox_pull_requests', 'sandbox_messages', 'sandbox_changes'] loop
    execute format('grant select on traceeval.%I to traceeval_member', t);
    execute format('create policy own_read on traceeval.%I for select to traceeval_member using (sandbox_id in (select s.id from traceeval.sandboxes s))', t);
  end loop;
  foreach t in array array['sandbox_customers', 'sandbox_commerce_orders', 'sandbox_issues', 'sandbox_pull_requests', 'sandbox_messages'] loop
    execute format('grant insert on traceeval.%I to traceeval_member', t);
    execute format('create policy own_insert on traceeval.%I for insert to traceeval_member with check (traceeval_private.may_write_sandbox(sandbox_id))', t);
  end loop;
end $$;
grant update (status, refunded_amount_usd, delivered_at, updated_at) on traceeval.sandbox_commerce_orders to traceeval_member;
create policy own_update on traceeval.sandbox_commerce_orders for update to traceeval_member
  using (traceeval_private.may_write_sandbox(sandbox_id)) with check (traceeval_private.may_write_sandbox(sandbox_id));
grant update (state, merged_at) on traceeval.sandbox_pull_requests to traceeval_member;
create policy own_update on traceeval.sandbox_pull_requests for update to traceeval_member
  using (traceeval_private.may_write_sandbox(sandbox_id)) with check (traceeval_private.may_write_sandbox(sandbox_id));

-- Counts one hit and says whether the caller is still within the limit.
create function traceeval_private.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language sql security definer set search_path = '' as $$
  delete from traceeval_private.rate_limits where window_start < now() - interval '1 day';
  insert into traceeval_private.rate_limits as r (key, window_start)
  values (p_key, to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds))
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits <= p_limit;
$$;

-- Accounts ----------------------------------------------------------------------------------------------------
-- Supabase Auth may be shared with other apps, so there is no sign-up trigger. The profile is made on the first visit.
create function traceeval_private.ensure_profile(p_user uuid, p_email text, p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into traceeval.profiles (id, email, full_name)
  values (p_user, lower(p_email), left(coalesce(nullif(trim(p_name), ''), split_part(p_email, '@', 1)), 80))
  on conflict (id) do nothing;
$$;

-- Everyone who presses the demo button shares one account. Without this, a visitor could change its password or email
-- and lock out the next one.
create function traceeval_private.protect_demo_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(old.raw_app_meta_data ->> 'app', '') = 'traceeval' and coalesce(old.raw_app_meta_data ->> 'demo', '') = 'true' and (
       new.encrypted_password is distinct from old.encrypted_password
    or new.email              is distinct from old.email
    or coalesce(new.email_change, '') <> ''
    or coalesce(new.phone_change, '') <> '') then
    raise exception 'The demo account cannot be changed';
  end if;
  return new;
end $$;
create trigger traceeval_protect_demo_user before update on auth.users
  for each row execute function traceeval_private.protect_demo_user();

-- Functions are executable by everyone unless told otherwise.
revoke execute on all functions in schema traceeval_private from public;
grant execute on function traceeval_private.uid(), traceeval_private.visit(), traceeval_private.readable(uuid, text), traceeval_private.writable(uuid, text, boolean),
  traceeval_private.may_read_run(uuid), traceeval_private.may_write_run(uuid), traceeval_private.may_read_sandbox(uuid), traceeval_private.may_write_sandbox(uuid),
  traceeval_private.may_read_workflow(uuid), traceeval_private.may_read_suite(uuid), traceeval_private.is_builtin_tool(text) to traceeval_app, traceeval_member;
grant execute on function traceeval_private.hit_rate_limit(text, integer, integer), traceeval_private.ensure_profile(uuid, text, text) to traceeval_app;
grant usage on schema traceeval_private to supabase_auth_admin;
grant execute on function traceeval_private.protect_demo_user() to supabase_auth_admin;
