import type { OrchestrationMode } from "../agents/config";
import type { RiskLevel } from "../mcp/tools";
import type { AgentRole } from "./types";

export type GraphTool = { name: string; risk: RiskLevel | null };
export type GraphStep = { stepIndex: number; agentRole: AgentRole; toolName: string | null; outputPayload: Record<string, unknown> };
export type GraphNode = { id: string; kind: "AGENT" | "PERSON" | "TOOL"; title: string; note?: string; risk?: RiskLevel | null; x: number; y: number; width: number; /** The steps that happened here. Null when no run is shown. */ steps: number[] | null };
export type GraphEdge = { id: string; source: string; target: string; from: "right" | "top" | "bottom" | "trunk" | "gate"; to: "left" | "top" | "bottom"; label?: string; used: boolean | null; back?: boolean };
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[]; width: number; height: number };

const [AGENT_W, AGENT_H, TOOL_W, TOOL_H, ROW] = [172, 64, 262, 38, 48];

/**
 * A team as a graph: the agents in a row, and under the executor its tools. High-risk tools hang below a person, because
 * that is the only way to them. With `steps`, every node knows when the run was there. Pure, with fixed places: the same
 * team always looks the same.
 */
export function buildGraph({ mode, tools, steps, narrow }: { mode: OrchestrationMode; tools: GraphTool[]; steps?: GraphStep[] | undefined; narrow: boolean }): Graph {
  const at = (test: (s: GraphStep) => boolean) => steps?.filter(test).map((s) => s.stepIndex) ?? null;
  const team = mode === "PLANNER_EXECUTOR_VERIFIER";
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const used = (list: number[] | null) => (list ? list.length > 0 : null);

  // A tool that the team lacks can still be in the trace: a model may ask for anything, and is refused.
  const known = new Set(tools.map((t) => t.name));
  const strangers = [...new Set(steps?.flatMap((s) => (s.agentRole === "MCP_TOOL" && s.toolName && !known.has(s.toolName) ? [s.toolName] : [])))].map((name) => ({ name, risk: null }));
  const free = [...tools, ...strangers].filter((t) => t.risk !== "HIGH");
  const held = tools.filter((t) => t.risk === "HIGH");

  const executor = !team ? { x: narrow ? 0 : 60, y: 0 } : narrow ? { x: 0, y: 118 } : { x: 262, y: 0 };
  const agent = (id: "PLANNER" | "EXECUTOR" | "VERIFIER", title: string, note: string, place: { x: number; y: number }) => nodes.push({ id, kind: "AGENT", title, note, ...place, width: AGENT_W, steps: at((s) => s.agentRole === id) });
  if (team) agent("PLANNER", "Planner", "Writes the plan", { x: 0, y: 0 });
  agent("EXECUTOR", team ? "Executor" : "Agent", "Calls the tools", executor);
  if (team) {
    agent("VERIFIER", "Verifier", "Checks the answer", narrow ? { x: AGENT_W + 30, y: 118 } : { x: 524, y: 0 });
    const checks = at((s) => s.agentRole === "VERIFIER");
    const sentBack = at((s) => s.agentRole === "VERIFIER" && s.outputPayload.verdict === "REVISE");
    edges.push({ id: "plan", source: "PLANNER", target: "EXECUTOR", from: narrow ? "bottom" : "right", to: narrow ? "top" : "left", ...(!narrow && { label: "plan" }), used: used(at((s) => s.agentRole === "PLANNER")) });
    edges.push({ id: "answer", source: "EXECUTOR", target: "VERIFIER", from: "right", to: "left", ...(!narrow && { label: "answer" }), used: used(checks) });
    if (!steps || sentBack!.length) edges.push({ id: "back", source: "VERIFIER", target: "EXECUTOR", ...(narrow ? { from: "bottom", to: "bottom" } as const : { from: "top", to: "top" } as const), label: narrow ? "back" : "sent back", used: used(sentBack), back: true });
  }

  const top = executor.y + AGENT_H + 56;
  const indent = executor.x + 44;
  const tool = (t: GraphTool, x: number, y: number, source: string) => {
    const visits = at((s) => s.agentRole === "MCP_TOOL" && s.toolName === t.name);
    nodes.push({ id: `tool:${t.name}`, kind: "TOOL", title: t.name, risk: t.risk, x, y, width: TOOL_W, steps: visits });
    edges.push({ id: `to:${t.name}`, source, target: `tool:${t.name}`, from: "trunk", to: "left", used: used(visits) });
  };
  free.forEach((t, i) => tool(t, indent, top + i * ROW, "EXECUTOR"));
  let bottom = top + free.length * ROW;
  if (held.length) {
    // Beside the free tools when there is room, below them when there is not.
    const person = narrow ? { x: indent, y: bottom + (free.length ? 10 : 0) } : { x: free.length ? indent + TOOL_W + 40 : indent, y: top };
    const answers = at((s) => s.agentRole === "HUMAN_APPROVAL");
    nodes.push({ id: "PERSON", kind: "PERSON", title: "A person", note: "Approves, changes or rejects", ...person, width: TOOL_W, steps: answers });
    edges.push({ id: "ask", source: "EXECUTOR", target: "PERSON", ...(!narrow && free.length ? { from: "gate", to: "top" } as const : { from: "trunk", to: "left" } as const), used: used(answers) });
    held.forEach((t, i) => tool(t, person.x + (narrow ? 34 : 44), person.y + AGENT_H + 14 + i * ROW, "PERSON"));
    bottom = Math.max(bottom, person.y + AGENT_H + 14 + held.length * ROW);
  }
  return { nodes, edges, width: Math.max(...nodes.map((n) => n.x + n.width)), height: Math.max(bottom - (ROW - TOOL_H), executor.y + AGENT_H) };
}
export const NODE_HEIGHT = { AGENT: AGENT_H, PERSON: AGENT_H, TOOL: TOOL_H } as const;
