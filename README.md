# TraceEval Studio

A studio for teams of AI agents. Every step they take is recorded, and a refund, an email to a customer or a merge waits until a person says yes.

**Live:** https://traceeval-studio.vercel.app

**Try this:**
- On the front page, decide yourself whether the agent may pay $120, and see how the run goes on.
- Press "Open the live demo". A refund is waiting at the top: this is the exact call the agent wants to make, and nothing has been paid.
- Open "Customer C-117 says the casserole from ORD-871…". Follow it step by step, then look at "What it changed" and find the same order under "Tools".
- Open the run that ended with "Loop stopped". The same search three times in a row, and the third one was not run.
- Under "Evaluations", see why version 2 of a prompt is better on average and still broke something.

**Status:** phase 1 of 4. The teams, the tools and their sandbox, six recorded runs and the evaluations can be looked at. Starting your own runs and answering approvals come in phase 2.

The runs and scores in the demo are samples. What the agents say was written by hand; the tool calls were really carried out in the sandbox, and tokens, costs and checkpoints follow from the conversation. The evaluation scores are not measurements of a model.

## How it fits together

```mermaid
flowchart LR
  Goal[Goal from the playground,<br/>an evaluation or the API] --> P[Planner]
  subgraph Engine [State machine, phase 2]
    P --> X[Executor]
    X -->|asks for a tool| R{Risk level<br/>of the tool}
    R -->|low, medium| T[Run the tool]
    R -->|high| H[[Stop and wait<br/>for a person]]
    H -->|approve or edit| T
    H -->|reject with a reason| X
    T --> X
    X -->|answer| V[Verifier]
    V -->|not backed by the tools| X
  end
  T <--> S[(Sandbox:<br/>orders, issues, pull requests, messages)]
  Engine -->|one row per step| C[(trace_spans,<br/>append only)]
  C --> F[Timeline and forking, phase 3]
  C --> E[Judge and red team, phase 4]
```

The decision to stop is not made by a model. Each tool has a risk level, stored in the database, and the engine reads it before the tool runs. A prompt injection can change what an agent wants, not what it is allowed to do.

## What is already built

**A trace nobody can rewrite.** `trace_spans` takes inserts only. A trigger refuses every update, also from the server's own role, and a step goes only when its whole run is deleted. Each row stores the conversation up to that point, which is what resuming and forking will start from. The prompts are stored with the run, because a workflow changes later.

**Tools that really do something.** The three built-in MCP servers work on a small shop in PostgreSQL. A refund locks the order, counts in cents, and is refused when it is more than what is left. A check constraint says the same thing, so a wrong approval still cannot pay out $5,000. Triggers write down what each call changed, with its run and step.

**Isolation in the database.** The server connects as a role without rights of its own, and switches to a second role for each signed-in person. Row-level security then filters every query, so a forgotten `where` returns fewer rows and never somebody else's. Visitors of the demo share one account, and the same policies keep them out of each other's runs.

**No impostors.** A tool from an outside server cannot take the name of a built-in one, and its address has to be https.

| Tool | Server | Risk |
|---|---|---|
| `query_orders`, `get_customer_profile` | postgres-commerce-mcp | Low |
| `issue_order_refund`, `update_order_status` | postgres-commerce-mcp | High |
| `search_issues`, `get_pull_request_diff` | github-devops-mcp | Low |
| `merge_pull_request` | github-devops-mcp | High |
| `draft_internal_note` | comms-gateway-mcp | Low |
| `post_slack_message` | comms-gateway-mcp | Medium |
| `send_customer_email` | comms-gateway-mcp | High |

## Different from the spec

| Spec | Here | Why |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Not used | That key skips row-level security. The app has a database role of its own instead |
| `gemini-2.5-flash`, `gemini-2.5-pro` | `gemini-3.5-flash-lite`, `gemini-3.6-flash` | Google no longer offers the 2.5 models to new keys |
| Refunds above $50 need approval | Every refund does | The spec also says that high-risk tools never run by themselves. The stricter rule wins |
| `SEQUENTIAL_SUPERVISOR` mode | `PLANNER_EXECUTOR_VERIFIER` | Two names for one thing: the planner is the supervisor |
| Two agent teams | Three | The third is a single agent without a planner, and cannot change anything |
| One sandbox table | Orders, customers, issues, pull requests, messages | The other two servers need something to work on |

## Run it yourself

You need Node.js 22, PostgreSQL 16 or later for the tests, and a Supabase project for the app.

```bash
git clone https://github.com/ANDI-BACHDAR-DD/traceeval-studio && cd traceeval-studio
npm install
cp .env.example .env.local        # then fill it in
npm run dev
```

1. Run the files in `supabase/migrations` in order.
2. Give the app's role a password: `alter role traceeval_app password '…'`, and put it in `DATABASE_URL`.
3. For the demo button, run `supabase/demo.sql` with a bcrypt hash of a password, and set that password as `DEMO_PASSWORD`.

| Variable | Needed | What for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | Sign-in |
| `DATABASE_URL` | yes | The `traceeval_app` role, through the transaction pooler. Its host differs per project (`aws-0-…` or `aws-1-…`): copy it from "Connect" in Supabase |
| `DEMO_PASSWORD` | for the demo | The shared demo account |
| `GEMINI_API_KEY` | from phase 2 on | Running the agents |
| `APP_URL`, `NEXT_PUBLIC_GOOGLE_LOGIN` | no | A domain of your own, Google sign-in |

## Tests

```bash
npm test
```

The tests build a throwaway database from the real migrations, so the policies they check are the ones in production. They cover who can see and change what, that no step can be rewritten, that no high-risk tool in a sample ran without a yes, each tool with its refusals, two refunds arriving at once, and the scoring.

## Author

[Andi Bachdar DD](https://andi-bachdar-dd.vercel.app).
