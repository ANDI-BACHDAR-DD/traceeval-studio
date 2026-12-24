import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const controlStyles = "w-full rounded border border-[#7d8a96] bg-paper px-3.5 text-base placeholder:text-[#5f6c78] disabled:cursor-not-allowed disabled:bg-ground disabled:text-muted aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger";

export const Input = ({ className, ...props }: ComponentProps<"input">) => <input className={cn(controlStyles, "h-11", className)} {...props} />;

/** Label, hint and error tied to one control through id and aria-describedby. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string | undefined; children: (props: { id: string; name: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode }) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium">{label}</label>
      {children({ id, name: id, ...(describedBy && { "aria-describedby": describedBy }), ...(error && { "aria-invalid": true as const }) })}
      {hint && <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-sm font-medium text-danger">{error}</p>}
    </div>
  );
}

export function FormMessage({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "success" }) {
  if (!children) return null;
  return <p role={tone === "error" ? "alert" : "status"} className={cn("rounded px-3.5 py-2.5", tone === "error" ? "bg-danger-soft text-danger" : "bg-ok-soft text-ok")}>{children}</p>;
}
