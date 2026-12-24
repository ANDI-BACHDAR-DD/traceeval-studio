type Price = { from: string; input: number; output: number };

/**
 * US dollars per million tokens on the paid tier, from https://ai.google.dev/gemini-api/docs/pricing (December 2026).
 * The spec names gemini-2.5-flash and gemini-2.5-pro, which Google no longer offers to new API keys.
 */
export const MODELS: Record<string, { label: string; note: string; prices: Price[] }> = {
  "gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite", note: "Fast and cheap. The default.", prices: [{ from: "2026-01-01", input: 0.3, output: 2.5 }] },
  "gemini-3.6-flash": { label: "Gemini 3.6 Flash", note: "Reasons better, answers slower.", prices: [{ from: "2026-01-01", input: 0.75, output: 3.75 }, { from: "2027-01-01", input: 1.5, output: 7.5 }] },
};
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const modelLabel = (id: string) => MODELS[id]?.label ?? id;

/** What a model turn cost at the price of that day, to a millionth of a dollar. An unknown model costs nothing we could name. */
export function costUsd(modelId: string, tokensIn: number, tokensOut: number, at: Date): number {
  const day = at.toISOString().slice(0, 10);
  const price = MODELS[modelId]?.prices.findLast((p) => p.from <= day);
  // Dollars per million tokens is millionths of a dollar per token.
  return price ? Math.round(tokensIn * price.input + tokensOut * price.output) / 1e6 : 0;
}
