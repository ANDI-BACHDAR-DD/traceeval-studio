# TraceEval Studio

A studio for teams of AI agents. Every step they take is recorded, and a refund, an email to a customer or a merge waits until a person says yes.

**Live:** https://traceeval-studio.vercel.app

**Try this:**
- On the front page, decide yourself whether the agent may pay $120, and see how the run goes on.
- Press "Open the live demo". A refund is waiting at the top. Choose "Look and decide", then approve it, change the amount, or reject it with a reason, and watch the agent go on from there.
- Under "Playground", start a run of your own. The steps appear as they are saved. Close the tab in the middle: the run goes on without you.
- Under "Tools", call a tool yourself and read the JSON-RPC messages, or connect a public MCP server.
- Open "Customer C-117 says the casserole from ORD-871…". Follow it step by step, then look at "What it changed" and find the same order under "Tools".
- Open the run that ended with "Loop stopped". Follow the link to the step before the repeated calls, add "If a search finds nothing, change the words" to the instructions, and start a branch: same run, same shop, another end.
- In any run, switch the flamegraph from time to tokens. Every turn reads the whole conversation again, and it shows.
- Under "Evaluations", see why version 2 of a prompt is better on average and still broke something.

**Status:** phase 3 of 4. Teams can be run, changed and copied, calls can be approved, tools can be tried, and a run can be taken up again from any step. Running the evaluations comes in phase 4.

What you start yourself is answered by a real model. The runs marked "Sample" and the scores in the demo are not. What the agents say was written by hand; the tool calls were really carried out in the sandbox, and tokens, costs and checkpoints follow from the conversation. The evaluation scores are not measurements of a model.

## How it fits together

```mermaid
flowchart LR
  Goal[Goal from the playground,<br/>an evaluation or the API] --> P[Planner]
  subgraph Engine [State machine]
    P --> X[Executor]
    X -->|asks for a tool| L{Third identical<br/>call in a row?}
    L -->|yes| Z[Stop: loop]
    L -->|no| R{Risk level<br/>of the tool}
    R -->|low, medium| T[Run the tool]
    R -->|high| H[[Stop and wait<br/>for a person]]
    H -->|approve or edit| T
    H -->|reject with a reason| X
    T --> X
    X -->|answer| V[Verifier]
    V -->|not backed by the tools| X
  end
  T <--> S[(Sandbox:<br/>orders, issues, pull requests, messages)]
  T <-->|https, public addresses only| O[Other MCP servers]
  Engine -->|one row per step| C[(trace_spans,<br/>append only)]
  C --> F[Flamegraph, graph,<br/>checkpoints]
  F -->|branch from a step| B[(New run: copied steps,<br/>shop taken back in time)]
  B --> Engine
  C --> E[Judge and red team, phase 4]
```

The decision to stop is not made by a model. Each tool has a risk level, stored in the database, and the engine reads it before the tool runs. A prompt injection can change what an agent wants, not what it is allowed to do.

## How a run works

**The conversation is the state.** What happens next is decided by one pure function, `nextMove()` in `src/lib/agents/machine.ts`, from nothing but the stored messages. Going on after a crash, after a person's answer, or from an older step is therefore the same operation, and it can be tested without a model or a database.

**A step is saved completely or not at all.** The change a tool makes, the step that records it and the new state of the run share one transaction. A refund without a trace, or a trace of a refund that never happened, cannot exist.

**One worker per run.** A worker takes a lease and renews it with every step. If the function dies, the lease runs out after two minutes and the next request goes on from the last step. A worker that was only slow finds its lease gone and can no longer write.

**An answer is for one call.** An approval names the call it was given for, and the run is locked while it is recorded. A double click, or a tab that was opened before the last answer, gets a 409 and approves nothing.

**Three ways to answer.** Approve runs the call. Changed arguments are checked like the model's own, and the agent is told what was changed. A rejection goes back into the conversation as the result of the call, with the reason.

**Guards.** The third identical call in a row is recorded and not run: arguments are compared as JSON with sorted keys. A limit of model turns ends every run that does not finish. The verifier can send an answer back twice. A tool the team does not have is refused, whatever the model was talked into asking for.

**Busy models.** An overloaded, slow or garbled answer is tried again after a pause, in turns with the second model. The trace keeps the model that really answered, and its price.

**Tools of other servers.** The app speaks MCP over streamable HTTP and SSE, to public https addresses only. The address is checked when the socket connects, so a name that changes its mind after the check does not help, and redirects are refused. New tools start as high risk, because what a server says about its own tools is only a claim. An outside call that was sent and never answered is reported as unknown and not repeated: a second payment is worse than an open question.

## Going back in time

A branch is a new run that shares the first steps with an old one. `POST /api/traces/[runId]/fork` takes the step to go on after, and what should be different: the instructions, the model, the step limit, the plan, or what a tool returned.

**The shop goes back as well.** Without that, a branch from before a refund would start in a shop where the refund had already happened. Triggers wrote down every change with the row before it, so the copy of the shop is taken back change by change: for each row, the oldest change that has to go tells what to put there. The first run and its shop are not touched.

**The date stays.** A branch started next month still thinks it is the day of the first run. Otherwise "delivered 6 days ago" would have turned into "too late for a refund", and the comparison would be about the calendar.

**An approval is not inherited.** A yes was given for one call in one run. A branch from a high-risk call is held again, and a branch from the hold itself asks the same question again.

**One rule, two places.** `forkPoint()` in `src/lib/trace/fork.ts` says after which steps a branch makes sense. The page uses it to explain why a step cannot be used and which one can, and the server uses it to refuse. A test compares it with what the engine would do, for every step of every sample.

**What a step cost.** The flamegraph has three levels: the run, the agent at work, the single steps. Its width is time, tokens or money. The time a person took is cut out and drawn as a holding line, because four minutes of waiting would leave no room for seven seconds of work.

## What it stands on

**A trace nobody can rewrite.** `trace_spans` takes inserts only. A trigger refuses every update, also from the server's own role, and a step goes only when its whole run is deleted. Each row stores the conversation up to that point, which is what a branch starts from. The prompts are stored with the run, because a workflow changes later.

**Tools that really do something.** The three built-in MCP servers work on a small shop in PostgreSQL. A refund locks the order, counts in cents, and is refused when it is more than what is left. A check constraint says the same thing, so a wrong approval still cannot pay out $5,000. Triggers write down what each call changed, with its run and step.

**Isolation in the database.** The server connects as a role without rights of its own, and switches to a second role for each signed-in person. Row-level security then filters every query, so a forgotten `where` returns fewer rows and never somebody else's. Visitors of the demo share one account, and the same policies keep them out of each other's runs.

**No impostors.** A tool from an outside server cannot take the name of a built-in one, also not with dashes or capitals, and its address has to be https.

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
| Supabase Realtime for live steps | The response of the request that does the work | Realtime would need the browser roles to read these tables, and they can read nothing. Another tab asks every two seconds |
| Rejecting without a word | A reason is needed | Without one the agent can only guess, and often asks again |
| External MCP servers | Without a sign-in | No token of somebody else's service is ever stored here |
| Branch from any step | From any step after which something can still happen | After a given approval, a stopped loop or the end there is nothing to do again. The page says which step to use instead |
| Recharts for the flamegraph | HTML and a layout function | A flamegraph is rectangles with text. This way every bar is a button, for the keyboard too |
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
| `GEMINI_API_KEY` | for runs | The agents. Without it, everything else works and the run button is off |
| `APP_URL`, `NEXT_PUBLIC_GOOGLE_LOGIN` | no | A domain of your own, Google sign-in |

## Tests

```bash
npm test
```

The tests build a throwaway database from the real migrations, so the policies they check are the ones in production. They cover who can see and change what, that no step can be rewritten, that no high-risk tool in a sample ran without a yes, each tool with its refusals, two refunds arriving at once, and the scoring.

The engine is tested through the real AI SDK with a pretend model that follows a script: approving, changing and rejecting a call, three answers at once, loops, the step limit, a worker that dies in the middle, a busy model, and calls that must not be repeated. The MCP client talks to a real server on the same machine, over both transports.

Branches are tested against the database: the shop after each step of a run with two refunds of one order, a branch of a branch, a sample whose shop was used by later runs, and that the original is never touched.

## Author

[Andi Bachdar DD](https://andi-bachdar-dd.vercel.app).
