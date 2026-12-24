import Link from "next/link";
import { modelLabel } from "@/lib/agents/models";
import type { listWorkflows } from "@/lib/workspace";
import { plural } from "@/lib/utils";
import { SampleBadge } from "./badges";

type Team = Awaited<ReturnType<typeof listWorkflows>>[number];
export const MODE_TEXT: Record<Team["orchestrationMode"], string> = { PLANNER_EXECUTOR_VERIFIER: "Planner, executor and verifier", SINGLE_REACT: "One agent" };

export const TeamList = ({ teams }: { teams: Team[] }) => (
  <ul className="divide-y border-y">
    {teams.map((team) => (
      <li key={team.id} className="group relative grid gap-x-10 gap-y-2 py-5 md:grid-cols-[1fr_17rem]">
        <div>
          <h3 className="text-lg font-bold"><Link href={`/dashboard/agents/${team.id}`} className="underline-offset-4 group-hover:underline after:absolute after:inset-0">{team.name}</Link></h3>
          <p className="mt-1 max-w-2xl text-muted">{team.description}</p>
        </div>
        <div className="text-sm">
          <p>{MODE_TEXT[team.orchestrationMode]}</p>
          <p className="text-muted">{plural(team.enabledTools.length, "tool")}, {modelLabel(team.modelId)}, {team.promptVersion}</p>
          {team.isSample && <p className="mt-2"><SampleBadge /></p>}
        </div>
      </li>
    ))}
  </ul>
);
