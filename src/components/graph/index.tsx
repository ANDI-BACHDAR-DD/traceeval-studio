"use client";

import dynamic from "next/dynamic";

/** The graph library measures the page, so it only runs in the browser, and only where a graph is shown. */
export const AgentGraph = dynamic(() => import("./agent-graph"), { ssr: false, loading: () => <div className="grid h-80 place-items-center rounded border text-muted">Drawing the graph</div> });
