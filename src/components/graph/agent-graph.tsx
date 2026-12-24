"use client";

import "@xyflow/react/dist/base.css";
import { BaseEdge, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { Hand } from "lucide-react";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import type { OrchestrationMode } from "@/lib/agents/config";
import { buildGraph, NODE_HEIGHT, type GraphEdge, type GraphNode, type GraphStep, type GraphTool } from "@/lib/trace/graph";
import { cn } from "@/lib/utils";
import { RISK_TEXT } from "../badges";

const StepPick = createContext<{ selected: number | null; pick: ((step: number) => void) | null }>({ selected: null, pick: null });
type BoxNode = Node<{ node: GraphNode }, "box">;
type LineEdge = Edge<{ edge: GraphEdge }, "line">;
const hidden = "!size-px !min-h-0 !min-w-0 !border-0 !bg-transparent";

/** The numbers of the steps that happened at a node. Each one opens its step. */
function Visits({ steps, max }: { steps: number[]; max: number }) {
  const { selected, pick } = use(StepPick);
  const shown = steps.length > max ? steps.slice(0, max - 1) : steps;
  return (
    <span className="nodrag nopan pointer-events-auto flex shrink-0 gap-1">
      {shown.map((step) => <button key={step} type="button" onClick={() => pick?.(step)} aria-label={`Open step ${step + 1}`} aria-pressed={step === selected} className="num h-6 min-w-6 rounded-xs bg-ground px-1 text-sm text-ink hover:bg-line aria-pressed:bg-ink aria-pressed:text-white">{step + 1}</button>)}
      {shown.length < steps.length && <span className="self-center text-sm text-muted">+{steps.length - shown.length}</span>}
    </span>
  );
}

function Box({ data: { node } }: NodeProps<BoxNode>) {
  const idle = node.steps?.length === 0;
  const visits = node.steps && node.steps.length > 0 && <Visits steps={node.steps} max={node.kind === "TOOL" ? 2 : 5} />;
  return (
    <div style={{ width: node.width, height: NODE_HEIGHT[node.kind] }} className={cn(
      "flex items-center justify-between gap-2 rounded border bg-paper px-3 text-left",
      node.kind === "AGENT" && "border-2 border-model", node.kind === "PERSON" && "border-2 border-ink", node.kind === "TOOL" && "border-[#7d8a96]", idle && "border-line text-muted",
    )}>
      <Handle type="target" position={Position.Left} id="left" className={hidden} /><Handle type="target" position={Position.Top} id="top" className={hidden} />
      <Handle type="target" position={Position.Bottom} id="bottom" className={hidden} style={{ left: "62%" }} />
      <Handle type="source" position={Position.Right} id="right" className={hidden} /><Handle type="source" position={Position.Top} id="top" className={hidden} /><Handle type="source" position={Position.Bottom} id="bottom" className={hidden} />
      <Handle type="source" position={Position.Bottom} id="trunk" className={hidden} style={{ left: 20 }} />
      <Handle type="source" position={Position.Bottom} id="gate" className={hidden} style={{ left: 60 }} />
      {node.kind === "TOOL" ? (
        <span className="flex min-w-0 items-center gap-2" title={node.risk ? `${node.title}: ${RISK_TEXT[node.risk].name.toLowerCase()}` : node.title}>
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", node.risk === "HIGH" ? "bg-hold ring-1 ring-ink" : node.risk === "MEDIUM" ? "bg-hold-soft ring-1 ring-ink" : node.risk === "LOW" ? "bg-tool" : "bg-danger")} />
          <span className="truncate font-mono text-[0.8125rem]">{node.title}</span>
          <span className="sr-only">{node.risk ? RISK_TEXT[node.risk].name : "not one of the team's tools"}</span>
        </span>
      ) : (
        <span className="min-w-0"><span className="flex items-center gap-1.5 font-bold">{node.kind === "PERSON" && <Hand className="size-4 shrink-0" aria-hidden />}{node.title}</span>{visits || <span className="block truncate text-sm text-muted">{node.note}</span>}</span>
      )}
      {node.kind === "TOOL" && visits}
    </div>
  );
}

function Line({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<LineEdge>) {
  const edge = data!.edge;
  const color = edge.used === false ? "var(--color-line)" : "var(--color-ink)";
  const bend = edge.from === "top" ? -34 : 34;
  // Down the trunk, then to the side: what hangs below an agent reads like a list.
  const [path, x, y] = edge.from === "trunk" ? [`M${sourceX},${sourceY} V${targetY} H${targetX}`, 0, 0]
    // Over the free tools and down to the person.
    : edge.from === "gate" ? [`M${sourceX},${sourceY} V${sourceY + 28} H${targetX} V${targetY}`, 0, 0]
    : edge.back ? [`M${sourceX},${sourceY} C${sourceX},${sourceY + bend} ${targetX},${targetY + bend} ${targetX},${targetY}`, (sourceX + targetX) / 2, sourceY + bend * 0.75]
      : getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 3 });
  return (
    <>
      <BaseEdge id={id} path={path} {...(markerEnd && edge.from !== "trunk" && edge.from !== "gate" && { markerEnd })} style={{ stroke: color, strokeWidth: edge.used ? 2 : 1.25, ...(edge.back && { strokeDasharray: "5 4" }) }} />
      {edge.label && <EdgeLabelRenderer><span className="absolute bg-paper px-1 text-sm text-muted" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>{edge.label}</span></EdgeLabelRenderer>}
    </>
  );
}

const nodeTypes = { box: Box };
const edgeTypes = { line: Line };

/** A team and its tools. With steps, also the way a run took through it. */
export default function AgentGraph({ mode, tools, steps, selected = null, onSelect }: { mode: OrchestrationMode; tools: GraphTool[]; steps?: GraphStep[]; selected?: number | null; onSelect?: (step: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<boolean | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry!.contentRect.width < 700));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const graph = useMemo(() => buildGraph({ mode, tools, steps, narrow: narrow ?? false }), [mode, tools, steps, narrow]);
  const nodes = useMemo((): BoxNode[] => graph.nodes.map((node) => ({ id: node.id, type: "box", position: { x: node.x, y: node.y }, data: { node }, width: node.width, height: NODE_HEIGHT[node.kind], focusable: false })), [graph]);
  const edges = useMemo((): LineEdge[] => graph.edges.map((edge) => ({ id: edge.id, type: "line", source: edge.source, target: edge.target, sourceHandle: edge.from, targetHandle: edge.to, data: { edge }, focusable: false, markerEnd: { type: "arrowclosed" as const, color: edge.used === false ? "#d3dae1" : "#17212b", width: 16, height: 16 } })), [graph]);
  return (
    <StepPick value={{ selected, pick: onSelect ?? null }}>
      <div ref={box} className="rounded border bg-paper" style={{ height: graph.height + 76 }}>
        {narrow !== null && (
          <ReactFlow
            key={String(narrow)} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: 0.04, maxZoom: 1 }} minZoom={0.4} maxZoom={1.6}
            nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} preventScrolling={false} zoomOnDoubleClick={false} proOptions={{ hideAttribution: false }}
            aria-label="Graph of the team and its tools"
          >
            <Controls showInteractive={false} position="top-right" className="overflow-hidden rounded border bg-paper [&_button]:grid [&_button]:size-8 [&_button]:place-items-center [&_button]:border-b [&_button]:last:border-0 [&_button]:hover:bg-ground [&_svg]:size-3.5" />
          </ReactFlow>
        )}
      </div>
    </StepPick>
  );
}
