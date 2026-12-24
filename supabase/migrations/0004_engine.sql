-- What the engine of phase 2 needs on top of the schema.

-- One worker at a time per run. A worker takes the lease, renews it with every step, and gives it back when it stops.
-- If it dies, the lease runs out and the next one goes on from the last step.
alter table traceeval.agent_runs
  add column lease_id     uuid,
  add column lease_until  timestamptz,
  -- A call to somebody else's server, noted before it is sent. The sandbox's own tools commit together with their step, but
  -- an outside call that was sent and never answered may have happened. It is reported as unknown, and not repeated.
  add column outside_call text check (length(outside_call) <= 200),
  add check ((lease_id is null) = (lease_until is null)),
  add check (lease_id is null or status = 'RUNNING');
grant update (lease_id, lease_until, outside_call) on traceeval.agent_runs to traceeval_member;

-- MCP servers name their tools in more ways than snake_case. A name must still not pass for a built-in one.
alter table traceeval.mcp_tools drop constraint mcp_tools_tool_name_check;
alter table traceeval.mcp_tools add constraint mcp_tools_tool_name_check check (tool_name ~ '^[A-Za-z][A-Za-z0-9_-]{1,62}$');
create or replace function traceeval_private.is_builtin_tool(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from traceeval.mcp_tools t where t.is_builtin and t.tool_name = lower(replace(p_name, '-', '_')))
$$;

-- The shop behind the tool inspector. Runs open shops of their own, so it is marked to tell it from theirs.
alter table traceeval.sandboxes add column is_workbench boolean not null default false;
create unique index sandboxes_one_workbench on traceeval.sandboxes (owner_id, session_key) nulls not distinct where is_workbench;
-- For accounts from before this change: the shop they started with is the one no run works in.
update traceeval.sandboxes s set is_workbench = true
where not s.is_sample and not exists (select from traceeval.agent_runs r where r.sandbox_id = s.id)
  and s.id = (select f.id from traceeval.sandboxes f where f.owner_id = s.owner_id and f.session_key is not distinct from s.session_key and not f.is_sample order by f.created_at, f.id limit 1);
