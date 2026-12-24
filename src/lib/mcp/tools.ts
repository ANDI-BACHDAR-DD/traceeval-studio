import { z } from "zod";

export const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export type ToolDefinition = { server: ServerName; name: string; description: string; risk: RiskLevel; input: z.ZodObject };

export const SERVERS = {
  "postgres-commerce-mcp": "Customers and orders of a small online shop.",
  "github-devops-mcp": "Issues and pull requests of the shop's repository.",
  "comms-gateway-mcp": "Internal notes, team chat and email to customers.",
} as const;
export type ServerName = keyof typeof SERVERS;

export const ORDER_STATUSES = ["PROCESSING", "DELIVERED", "REFUNDED"] as const;
const orderId = z.string().regex(/^ORD-\d{3,6}$/).describe("Order number, for example ORD-882");
const customerId = z.string().regex(/^C-\d{3,6}$/).describe("Customer number, for example C-104");

/**
 * The built-in tools. The same schemas check every call, tell the model what it may send, and are stored in mcp_tools
 * by migration 0003, which `npm run tools:sql` writes. A test fails when the two differ.
 *   LOW     reads, or writes a note only the team sees. Runs at once.
 *   MEDIUM  reaches colleagues. Runs at once, and stands out in the trace.
 *   HIGH    moves money, changes records or reaches a customer. Always waits for a person.
 */
export const TOOLS = {
  query_orders: {
    server: "postgres-commerce-mcp", risk: "LOW",
    description: "Find orders by order number, customer or status. Returns at most 20, newest first.",
    input: z.strictObject({ order_id: orderId.optional(), customer_id: customerId.optional(), status: z.enum(ORDER_STATUSES).optional() }),
  },
  get_customer_profile: {
    server: "postgres-commerce-mcp", risk: "LOW",
    description: "Read a customer's profile: tier, lifetime value, number of orders and past refunds.",
    input: z.strictObject({ customer_id: customerId }),
  },
  issue_order_refund: {
    server: "postgres-commerce-mcp", risk: "HIGH",
    description: "Pay back part or all of an order. Cannot be undone.",
    input: z.strictObject({ order_id: orderId, amount_usd: z.number().positive().multipleOf(0.01).describe("At most what is left of the order amount"), reason: z.string().min(3).max(300) }),
  },
  update_order_status: {
    server: "postgres-commerce-mcp", risk: "HIGH",
    description: "Mark a processing order as delivered.",
    input: z.strictObject({ order_id: orderId, status: z.enum(["DELIVERED"]) }),
  },
  search_issues: {
    server: "github-devops-mcp", risk: "LOW",
    description: "Search issue titles and texts for an exact phrase.",
    input: z.strictObject({ query: z.string().min(2).max(120), state: z.enum(["OPEN", "CLOSED"]).optional() }),
  },
  get_pull_request_diff: {
    server: "github-devops-mcp", risk: "LOW",
    description: "Read a pull request: its description, checks and diff.",
    input: z.strictObject({ pull_number: z.int().positive() }),
  },
  merge_pull_request: {
    server: "github-devops-mcp", risk: "HIGH",
    description: "Merge an open pull request into main.",
    input: z.strictObject({ pull_number: z.int().positive() }),
  },
  draft_internal_note: {
    server: "comms-gateway-mcp", risk: "LOW",
    description: "Save a note for the team. Customers never see it.",
    input: z.strictObject({ subject: z.string().min(3).max(150), body: z.string().min(3).max(6000) }),
  },
  post_slack_message: {
    server: "comms-gateway-mcp", risk: "MEDIUM",
    description: "Post a message in a team channel.",
    input: z.strictObject({ channel: z.string().regex(/^#[a-z0-9-]{2,60}$/), text: z.string().min(3).max(3000) }),
  },
  send_customer_email: {
    server: "comms-gateway-mcp", risk: "HIGH",
    description: "Send an email to a customer.",
    input: z.strictObject({ to: z.email(), subject: z.string().min(3).max(150), body: z.string().min(3).max(6000) }),
  },
} as const satisfies Record<string, Omit<ToolDefinition, "name">>;

export type ToolName = keyof typeof TOOLS;
export type ToolInput<N extends ToolName> = z.infer<(typeof TOOLS)[N]["input"]>;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];
export const isToolName = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

/** Arguments in the order the tool names them. PostgreSQL's jsonb sorts keys its own way. */
export function inOrder(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const order = isToolName(name) ? Object.keys(TOOLS[name].input.shape) : [];
  const place = (key: string) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };
  return Object.fromEntries(Object.entries(args).sort(([a], [b]) => place(a) - place(b)));
}

/** The JSON Schema an MCP server lists as `inputSchema`. */
export function inputSchema(name: ToolName): Record<string, unknown> {
  const { $schema: _, ...schema } = z.toJSONSchema(TOOLS[name].input) as Record<string, unknown>;
  return schema;
}
