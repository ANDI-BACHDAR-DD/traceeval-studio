import Link from "next/link";

/** Three steps of a trace, and the holding line they stop at. */
export const Logo = ({ href = "/" }: { href?: string }) => (
  <Link href={href} className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight whitespace-nowrap">
    <svg viewBox="0 0 28 28" className="size-7" aria-hidden>
      <rect width="28" height="28" rx="5" fill="var(--color-brand)" />
      <path d="M4 8h9M4 14h6M4 20h9" stroke="#fff" strokeWidth="3" />
      <path d="M17.500 4v20" stroke="var(--color-hold)" strokeWidth="3" />
      <path d="M23 4v20" stroke="var(--color-hold)" strokeWidth="3" strokeDasharray="4 4" />
    </svg>
    TraceEval Studio
  </Link>
);
