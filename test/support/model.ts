import { APICallError, type LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";

/** What the pretend model answers, one entry per turn. A number is an HTTP error of the provider. */
export type Line = { plan: string[] } | { call: [name: string, args: unknown]; say?: string; also?: [string, unknown][] } | { say: string } | { verdict: "PASS" | "REVISE"; reason: string } | /** Structured output of any shape. */ { json: unknown } | /** The provider refuses, and names the limit. */ { quota: string } | number;

const content = (line: Exclude<Line, number | { quota: string }>, turn: number) => {
  const text = (value: string) => [{ type: "text" as const, text: value }];
  if ("plan" in line) return text(JSON.stringify({ steps: line.plan }));
  if ("json" in line) return text(JSON.stringify(line.json));
  if ("verdict" in line) return text(JSON.stringify(line));
  if (!("call" in line)) return text(line.say);
  return [...(line.say ? text(line.say) : []), ...[line.call, ...(line.also ?? [])].map(([toolName, args], i) => ({
    type: "tool-call" as const, toolCallId: `provider-${turn}-${i}`, toolName, input: typeof args === "string" ? args : JSON.stringify(args), ...(i === 0 && { providerMetadata: { google: { thoughtSignature: `signature-${turn}` } } }),
  }))];
};

/** Plays a script and keeps what it was asked. Runs through the real AI SDK, so the conversation is really converted. */
export function actor(script: Line[], { onTurn }: { onTurn?: (turn: number) => Promise<void> | void } = {}) {
  const asked: { modelId: string; prompt: string; system: string; tools: string[] }[] = [];
  const source = (modelId: string): LanguageModel => new MockLanguageModelV4({
    modelId,
    doGenerate: async ({ prompt, tools }) => {
      const turn = asked.length;
      asked.push({ modelId, system: String(prompt.find((m) => m.role === "system")?.content), prompt: JSON.stringify(prompt.filter((m) => m.role !== "system")), tools: (tools ?? []).map((t) => t.name) });
      await onTurn?.(turn);
      const line = script[turn];
      if (line === undefined) throw new Error(`The script has no line for turn ${turn + 1}`);
      if (typeof line === "number") throw new APICallError({ message: "secret quota detail", url: "x", requestBodyValues: {}, statusCode: line });
      if (typeof line === "object" && "quota" in line) throw new APICallError({ message: "x", url: "x", requestBodyValues: {}, statusCode: 429, responseBody: JSON.stringify({ error: { details: [{ violations: [{ quotaId: line.quota }] }] } }) });
      return {
        content: content(line, turn), warnings: [],
        finishReason: { unified: "call" in (line as object) ? "tool-calls" as const : "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 1000, noCache: 1000, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 100, text: 100, reasoning: undefined } },
      };
    },
  });
  return { source, asked };
}
