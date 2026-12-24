import { startWithSamples } from "@/app/dashboard/actions";
import { SubmitButton } from "./ui/submit-button";

export const EmptyWorkspace = () => (
  <div className="rounded border bg-ground p-6 sm:p-8">
    <h2 className="text-xl font-bold">Start with three ready-made teams</h2>
    <p className="mt-2 max-w-2xl">You get a copy of the refund squad, the pull request reviewer and the refund analyst, and a small invented shop for their tools to work in. They are yours to change.</p>
    <form action={startWithSamples} className="mt-5"><SubmitButton pendingText="Setting up">Add the three teams</SubmitButton></form>
  </div>
);
