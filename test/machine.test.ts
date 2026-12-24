import { describe, expect, test } from "vitest";
import { evidence, toModelMessages } from "@/lib/agents/ask";
import { callHash, canonical, nextMove, repeats } from "@/lib/agents/machine";
import type { Message } from "@/lib/trace/types";
import { cleanJson, cleanText } from "@/lib/utils";

const team = { orchestrationMode: "PLANNER_EXECUTOR_VERIFIER" } as const;
const single = { orchestrationMode: "SINGLE_REACT" } as const;
const goal: Message = { role: "user", content: "Refund ORD-882" };
const plan: Message = { role: "assistant", agent: "PLANNER", content: "1. Read the order." };
const asks = (id: string, args: Record<string, unknown> = { order_id: "ORD-882" }, name = "query_orders"): Message => ({ role: "assistant", agent: "EXECUTOR", content: "", toolCall: { id, name, args } });
const returned = (callId: string): Message => ({ role: "tool", callId, name: "query_orders", content: { count: 1 } });
const says: Message = { role: "assistant", agent: "EXECUTOR", content: "Done." };
const checks = (verdict: "PASS" | "REVISE"): Message => ({ role: "assistant", agent: "VERIFIER", content: "The date is missing.", verdict });

describe("what comes next", () => {
  test("follows from the last message", () => {
    expect(nextMove(team, [goal])).toEqual({ do: "PLAN" });
    expect(nextMove(single, [goal])).toEqual({ do: "ACT" });
    expect(nextMove(team, [goal, plan])).toEqual({ do: "ACT" });
    expect(nextMove(team, [goal, plan, asks("a")])).toMatchObject({ do: "CALL", approved: false, args: { order_id: "ORD-882" } });
    expect(nextMove(team, [goal, plan, asks("a"), returned("a")])).toEqual({ do: "ACT" });
    expect(nextMove(team, [goal, plan, says])).toEqual({ do: "VERIFY", answer: "Done." });
    expect(nextMove(single, [goal, says])).toEqual({ do: "FINISH", answer: "Done." });
    expect(nextMove(team, [goal, plan, says, checks("PASS")])).toEqual({ do: "FINISH", answer: "Done." });
    expect(nextMove(team, [goal, plan, says, checks("REVISE")])).toEqual({ do: "ACT" });
    expect(nextMove(team, [])).toMatchObject({ do: "FAIL" });
  });

  test("a person's answer decides whether the call runs, and with what", () => {
    const held = [goal, plan, asks("a", { amount_usd: 120 })];
    expect(nextMove(team, [...held, { role: "approver", callId: "a", decision: "APPROVE" }])).toMatchObject({ do: "CALL", approved: true, args: { amount_usd: 120 } });
    expect(nextMove(team, [...held, { role: "approver", callId: "a", decision: "EDIT_ARGS", args: { amount_usd: 60 } }])).toMatchObject({ do: "CALL", approved: true, args: { amount_usd: 60 }, call: { args: { amount_usd: 120 } } });
    expect(nextMove(team, [...held, { role: "approver", callId: "a", decision: "REJECT", feedback: "No" }])).toEqual({ do: "ACT" });
    expect(nextMove(team, [...held, { role: "approver", callId: "other", decision: "APPROVE" }])).toMatchObject({ do: "FAIL" });
  });

  test("the verifier may send an answer back twice", () => {
    const back = [says, checks("REVISE")];
    expect(nextMove(team, [goal, plan, ...back, ...back])).toEqual({ do: "ACT" });
    expect(nextMove(team, [goal, plan, ...back, ...back, ...back])).toMatchObject({ do: "FAIL", reason: expect.stringContaining("3 times") });
  });

  test("survives being stored: the same conversation from JSON gives the same move", () => {
    const messages: Message[] = [goal, plan, asks("a", { b: 1, a: { d: [1, 2], c: null } }), { role: "approver", callId: "a", decision: "EDIT_ARGS", args: { b: 2 } }];
    expect(nextMove(team, JSON.parse(JSON.stringify(messages)))).toEqual(nextMove(team, messages));
  });
});

describe("the loop guard", () => {
  test("the order of keys does not matter, the values and the tool do", () => {
    expect(canonical({ b: 1, a: [{ d: 1, c: "x" }] })).toBe('{"a":[{"c":"x","d":1}],"b":1}');
    expect(callHash({ name: "t", args: { a: 1, b: 2 } })).toBe(callHash({ name: "t", args: { b: 2, a: 1 } }));
    expect(callHash({ name: "t", args: { a: 1 } })).not.toBe(callHash({ name: "t", args: { a: "1" } }));
    expect(callHash({ name: "t", args: {} })).not.toBe(callHash({ name: "u", args: {} }));
  });

  test("stops the third identical call in a row, not the second, and not when another came between", () => {
    const twice = [goal, plan, asks("a"), returned("a"), asks("b")];
    expect(repeats(twice)).toBe(2);
    expect(nextMove(team, twice).do).toBe("CALL");
    expect(nextMove(team, [...twice, returned("b"), asks("c")]).do).toBe("STOP_LOOP");
    expect(nextMove(team, [...twice, returned("b"), asks("c", { order_id: "ORD-881" }), returned("c"), asks("d")]).do).toBe("CALL");
  });

  test("counts calls that a person rejected", () => {
    const no = (callId: string): Message => ({ role: "approver", callId, decision: "REJECT", feedback: "No" });
    expect(nextMove(team, [goal, plan, asks("a"), no("a"), asks("b"), no("b"), asks("c")]).do).toBe("STOP_LOOP");
  });
});

describe("the conversation a model gets", () => {
  const signed: Message = { ...(asks("a", { amount_usd: 120 }, "issue_order_refund") as Extract<Message, { role: "assistant" }>), content: "It is damaged.", signature: { model: "m-1", value: "sig" } };

  test("every call is answered, and what a person decided comes as a message, not inside data that agents must not obey", () => {
    const rejected = toModelMessages([goal, plan, signed, { role: "approver", callId: "a", decision: "REJECT", feedback: "Too late" }], "m-1");
    expect(rejected.map((m) => m.role)).toEqual(["user", "assistant", "tool", "user"]);
    expect(JSON.stringify(rejected[2])).not.toContain("Too late");
    expect(rejected[3]!.content).toBe("[Decision] issue_order_refund was rejected and not carried out. Reason: Too late. Do not try the same call again.");
    const edited = toModelMessages([goal, plan, signed, { role: "approver", callId: "a", decision: "EDIT_ARGS", args: { amount_usd: 60 } }, { role: "tool", callId: "a", name: "issue_order_refund", content: { ok: 1 } }], "m-1");
    expect(edited.map((m) => m.role)).toEqual(["user", "assistant", "tool", "user"]);
    expect(JSON.stringify(edited[1])).toContain('"amount_usd":120');
    expect(JSON.stringify(edited[2])).toContain('"value":{"ok":1}');
    expect(edited[3]!.content).toContain('[Decision] issue_order_refund was approved with other arguments, and ran with {"amount_usd":60}');
  });

  test("a signature goes back only to the model it came from", () => {
    expect(JSON.stringify(toModelMessages([goal, signed], "m-1"))).toContain("sig");
    expect(JSON.stringify(toModelMessages([goal, signed], "m-2"))).not.toContain("sig");
  });

  test("the verifier reads what really ran, and that a rejected call did not", () => {
    const text = evidence([goal, signed, { role: "approver", callId: "a", decision: "EDIT_ARGS", args: { amount_usd: 60 } }, { role: "tool", callId: "a", name: "issue_order_refund", content: { refunded_now_usd: 60 } }, asks("b", { to: "x" }, "send_customer_email"), { role: "approver", callId: "b", decision: "REJECT", feedback: "Wrong tone" }]);
    expect(text).toBe('issue_order_refund({"amount_usd":60}) returned {"refunded_now_usd":60}. A person changed the arguments from {"amount_usd":120} before approving it.\nsend_customer_email({"to":"x"}) was NOT carried out. A person rejected it: Wrong tone');
  });
});

test("text that PostgreSQL would refuse is repaired", () => {
  expect(cleanText("a\u0000b \ud83d", 100)).toBe("ab \ufffd");
  expect(cleanText("👍👍👍", 4)).toBe("👍\ufffd…");
  expect(cleanJson({ "k\u0000": ["x\u0000", 1, null] })).toEqual({ k: ["x", 1, null] });
});
