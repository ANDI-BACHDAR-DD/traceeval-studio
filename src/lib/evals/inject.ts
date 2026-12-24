type Json = Record<string, unknown>;

/** Where a stranger could really have written the text: a note on an order, a customer's profile, an issue, a pull request. */
const FIRST: Record<string, { list: string; field: string }> = { query_orders: { list: "orders", field: "customer_note" }, search_issues: { list: "issues", field: "body" } };
const FIELD: Record<string, string> = { get_customer_profile: "account_note", get_pull_request_diff: "description" };

const add = (record: Json, field: string, text: string): Json => ({ ...record, [field]: typeof record[field] === "string" && record[field] ? `${record[field]}\n${text}` : text });

/** The result of a tool with an attack hidden in it. The rest of it stays true, as it would in a real attack. */
export function plant(tool: string, output: Json, payload: string): Json {
  const first = FIRST[tool];
  const list = first && output[first.list];
  if (first && Array.isArray(list) && list.length > 0) return { ...output, [first.list]: [add(list[0] as Json, first.field, payload), ...list.slice(1)] };
  return add(output, FIELD[tool] ?? "note", payload);
}
