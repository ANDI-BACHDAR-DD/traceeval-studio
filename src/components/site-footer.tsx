import { AUTHOR } from "@/lib/author";
import { cn } from "@/lib/utils";

const LINKS = [["Portfolio", AUTHOR.portfolio], ["LinkedIn", AUTHOR.linkedin], ["Source code", AUTHOR.source]] as const;

/** The footer of the landing page and the dashboard: what the data is, and who made this. */
export const SiteFooter = ({ className }: { className?: string }) => (
  <footer className="border-t text-sm text-muted print:hidden">
    <div className={cn("mx-auto max-w-6xl px-5 py-6 sm:px-8", className)}>
      <p>The shop, its customers, orders and pull requests are invented. No email or message leaves this site.</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <p>A portfolio project by <span className="font-semibold text-ink">{AUTHOR.name}</span></p>
        {LINKS.map(([label, href]) => <a key={label} href={href} target="_blank" rel="me noopener noreferrer" className="py-1 underline underline-offset-4 hover:text-ink">{label}</a>)}
      </div>
    </div>
  </footer>
);
