type Json = Record<string, unknown>;
export type ArgField = { name: string; kind: "text" | "long" | "number" | "boolean" | "choice" | "json"; required: boolean; hint?: string; options?: string[] };
export type Values = Record<string, string>;

/** Form fields for a tool's arguments, from its JSON Schema. What a plain field cannot hold is typed as JSON. */
export function fieldsOf(schema: Json | null, args: Json = {}): ArgField[] {
  const properties = (schema?.properties ?? {}) as Record<string, Json>;
  const required = Array.isArray(schema?.required) ? (schema.required as string[]) : [];
  const names = [...new Set([...Object.keys(args), ...Object.keys(properties)])];
  return names.map((name) => {
    const property = properties[name] ?? {};
    const value = args[name];
    const type = typeof property.type === "string" ? property.type : value === undefined || value === null ? undefined : typeof value;
    const options = Array.isArray(property.enum) && property.enum.every((o) => typeof o === "string") ? (property.enum as string[]) : undefined;
    const long = (typeof property.maxLength === "number" && property.maxLength > 300) || (typeof value === "string" && value.length > 80);
    const kind = options ? "choice" : type === "string" ? (long ? "long" : "text") : type === "number" || type === "integer" ? "number" : type === "boolean" ? "boolean" : "json";
    return { name, kind, required: required.includes(name), ...(typeof property.description === "string" && { hint: property.description }), ...(options && { options }) };
  });
}

export const valuesOf = (fields: ArgField[], args: Json = {}): Values =>
  Object.fromEntries(fields.map(({ name, kind }) => { const value = args[name]; return [name, value === undefined || value === null ? "" : kind === "json" ? JSON.stringify(value, null, 2) : String(value)]; }));

/** Back to arguments. An empty optional field is left out. The tool itself checks everything else. */
export function toArgs(fields: ArgField[], values: Values): { args: Json; errors: Record<string, string> } {
  const [args, errors]: [Json, Record<string, string>] = [{}, {}];
  for (const { name, kind, required } of fields) {
    const raw = values[name] ?? "";
    if (raw.trim() === "") { if (required) errors[name] = "This is needed."; continue; }
    if (kind === "number") {
      const n = Number(raw);
      if (Number.isFinite(n)) args[name] = n; else errors[name] = "Enter a number.";
    } else if (kind === "boolean") args[name] = raw === "true";
    else if (kind === "json") {
      try { args[name] = JSON.parse(raw); } catch { errors[name] = "This is not valid JSON."; }
    } else args[name] = raw;
  }
  return { args, errors };
}
