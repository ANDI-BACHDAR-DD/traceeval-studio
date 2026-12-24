"use client";

import type { ArgField, Values } from "@/lib/mcp/form";
import { cn } from "@/lib/utils";
import { controlStyles, Field, Input } from "../ui/field";

/** One field per argument. Used to change a held call and to try a tool. */
export function ArgsFields({ id, fields, values, errors, onChange }: { id: string; fields: ArgField[]; values: Values; errors: Record<string, string>; onChange: (values: Values) => void }) {
  if (fields.length === 0) return <p className="text-muted">This tool takes no arguments.</p>;
  return (
    <div className="space-y-4">
      {fields.map(({ name, kind, required, hint, options }) => {
        const value = values[name] ?? "";
        const set = (next: string) => onChange({ ...values, [name]: next });
        return (
          <Field key={name} id={`${id}-${name}`} label={required ? name : `${name} (optional)`} hint={hint} error={errors[name]}>
            {(p) => kind === "choice" || kind === "boolean"
              ? <select {...p} value={value} onChange={(e) => set(e.target.value)} className={cn(controlStyles, "h-11")}><option value="">{required ? "Choose one" : "Leave out"}</option>{(options ?? ["true", "false"]).map((o) => <option key={o}>{o}</option>)}</select>
              : kind === "long" || kind === "json"
                ? <textarea {...p} value={value} onChange={(e) => set(e.target.value)} rows={kind === "json" ? 4 : 7} className={cn(controlStyles, "py-2.5", kind === "json" && "font-mono text-sm")} />
                : <Input {...p} value={value} onChange={(e) => set(e.target.value)} inputMode={kind === "number" ? "decimal" : undefined} autoComplete="off" />}
          </Field>
        );
      })}
    </div>
  );
}
