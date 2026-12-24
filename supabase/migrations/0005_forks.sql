-- What a person changed when they started a branch from an older step, for example ["executorPrompt", "output"].
-- The changed values themselves are in the branch's config_snapshot and in its copy of the step.
alter table traceeval.agent_runs
  add column fork_edits jsonb not null default '[]' check (jsonb_typeof(fork_edits) = 'array' and jsonb_array_length(fork_edits) <= 10),
  add check (forked_from_step is not null or fork_edits = '[]');
