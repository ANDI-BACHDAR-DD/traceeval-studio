"use client";

import { useActionState, useState } from "react";
import { connectServerAction } from "@/app/dashboard/mcp/actions";
import type { FormState } from "@/lib/form";
import { Field, FormMessage, Input } from "../ui/field";
import { SubmitButton } from "../ui/submit-button";

export function ConnectForm() {
  const [url, setUrl] = useState("");
  const [state, connect] = useActionState<FormState, FormData>(connectServerAction, {});
  return (
    <form action={connect} className="max-w-2xl space-y-4" noValidate>
      <Field id="url" label="Address of an MCP server" hint="Streamable HTTP or SSE, over https, without a sign-in.">
        {(p) => <Input {...p} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" maxLength={500} />}
      </Field>
      <SubmitButton variant="outline" pendingText="Connecting">Connect</SubmitButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage tone="success">{state.success}</FormMessage>
    </form>
  );
}
