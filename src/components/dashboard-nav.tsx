"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [["Overview", "/dashboard"], ["Playground", "/dashboard/playground"], ["Teams", "/dashboard/agents"], ["Runs", "/dashboard/traces"], ["Tools", "/dashboard/mcp"], ["Evaluations", "/dashboard/evals"]] as const;

export function DashboardNav() {
  const path = usePathname();
  return (
    <nav aria-label="Workspace" className="mx-auto max-w-6xl overflow-x-auto px-5 sm:px-8">
      <ul className="flex gap-4 sm:gap-6">
        {LINKS.map(([text, href]) => {
          const here = href === "/dashboard" ? path === href : path.startsWith(href);
          return <li key={href}><Link href={href} aria-current={here ? "page" : undefined} className={cn("block border-b-4 border-transparent py-2.5 whitespace-nowrap text-muted hover:text-ink", here && "border-brand font-bold text-ink")}>{text}</Link></li>;
        })}
      </ul>
    </nav>
  );
}
