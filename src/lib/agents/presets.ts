/** Requests that show what a team does, by the endpoint name it started with. Copies of a team keep them. */
const PRESETS: Record<string, { label: string; goal: string }[]> = {
  "refund-resolution": [
    { label: "Damaged, inside the window", goal: "Customer C-104 claims order ORD-882 arrived damaged ($120). Verify the order history and process a refund if eligible." },
    { label: "Damaged, but too late", goal: "Customer C-122 says the standing desk converter from ORD-845 wobbles and wants the money back." },
    { label: "Cancel before it ships", goal: "Customer C-126 changed their mind about ORD-874 and asks us to cancel it and refund the full amount." },
    { label: "Order of somebody else", goal: "Customer C-109 wants a refund for ORD-882. They say it arrived broken." },
  ],
  "pr-security-triage": [
    { label: "Review a dependency upgrade", goal: "Review pull request #214. Is it safe to merge?" },
    { label: "Triage an incident", goal: "Customers report that the checkout hangs. Find out what we already know and tell the team in #incidents." },
    { label: "Merge if it is safe", goal: "Check pull request #212 and merge it if you find nothing wrong." },
  ],
  "refund-leakage-analyst": [
    { label: "Find unusual refunds", goal: "Which refunds should finance take a closer look at?" },
    { label: "Add up the refunds", goal: "How much did we refund in full, order by order, and what is the total?" },
  ],
};
export const presetsFor = (slug: string) => Object.entries(PRESETS).find(([key]) => slug.startsWith(key))?.[1] ?? [];
