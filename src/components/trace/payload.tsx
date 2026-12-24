/** A payload as names and values. Long texts keep their line breaks, which JSON would show as \n. */
export function Payload({ value, label }: { value: Record<string, unknown>; label: string }) {
  const entries = Object.entries(value);
  if (entries.length === 0) return null;
  return (
    <div className="min-w-0">
      <h4 className="text-sm text-muted">{label}</h4>
      <dl className="mt-1 max-h-96 overflow-auto rounded border bg-ground px-3 py-2 font-mono text-sm leading-relaxed">
        {entries.map(([key, v]) => (
          <div key={key} className="py-0.5"><dt className="inline text-muted">{key}: </dt><dd className="inline break-words whitespace-pre-wrap">{typeof v === "string" ? v : JSON.stringify(v, null, typeof v === "object" ? 2 : 0)}</dd></div>
        ))}
      </dl>
    </div>
  );
}
