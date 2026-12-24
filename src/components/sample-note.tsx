/** Said once on every page that shows samples, so nobody takes them for measurements. */
export const SampleNote = ({ kind }: { kind: "runs" | "scores" }) => (
  <p className="max-w-3xl text-sm text-muted">{kind === "runs"
    ? "Sample runs: what the agents say was written for this demo. The tool calls were really carried out in the sandbox, and tokens and costs follow from the texts."
    : "Sample data: these answers and scores were written for this demo, to show how a comparison reads. They are not measurements of a model."}</p>
);
