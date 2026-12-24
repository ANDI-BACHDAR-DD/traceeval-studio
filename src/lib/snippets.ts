/** Ready to paste. The key comes from the environment, so nobody commits it by copying an example. */
export const snippets = (base: string, slug: string, version: string, input: string) => ({
  curl: `curl -X POST ${base}/api/v1/invoke/${slug} \\
  -H "Authorization: Bearer $TRACEEVAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '${JSON.stringify({ input, version }).replaceAll("'", "'\\''")}'`,

  typescript: `type AgentRun = {
  trace_id: string;
  status: "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED" | "LOOP_DETECTED";
  output: string | null;
  stop_reason: string | null;
  pending_approval: { tool: string; arguments: Record<string, unknown>; approve_url: string } | null;
  usage: { model_turns: number; tokens: number; cost_usd: number; duration_ms: number };
  trace_url: string;
  status_url: string;
};

const headers = { Authorization: \`Bearer \${process.env.TRACEEVAL_API_KEY}\` };

async function read(response: Response): Promise<AgentRun> {
  const body = await response.json();
  if (!response.ok) throw new Error(\`\${body.error.code}: \${body.error.message}\`);
  return body;
}

let run = await read(await fetch("${base}/api/v1/invoke/${slug}", {
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
  body: JSON.stringify(${JSON.stringify({ input, version })}),
}));

// A high-risk call waits for a person. Ask again until somebody has decided.
while (run.status === "RUNNING" || run.status === "AWAITING_APPROVAL") {
  if (run.pending_approval) console.log("Waiting for approval:", run.pending_approval.approve_url);
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  run = await read(await fetch(run.status_url, { headers }));
}
console.log(run.status, run.output, run.trace_url);`,
});
