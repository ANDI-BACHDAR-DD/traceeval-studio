"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { createKeyAction, revokeKeyAction, type KeyState } from "@/app/dashboard/api/actions";
import { Button } from "../ui/button";
import { Field, FormMessage, Input } from "../ui/field";
import { SubmitButton } from "../ui/submit-button";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2_000); })}>{copied ? <><Check aria-hidden />Copied</> : <><Copy aria-hidden />{label}</>}</Button>;
}

export function NewKey() {
  const [state, create] = useActionState<KeyState, FormData>(createKeyAction, {});
  return (
    <div className="max-w-2xl">
      <form action={create} className="flex flex-wrap items-end gap-3" noValidate>
        <div className="w-full max-w-sm"><Field id="name" label="Name of the key">{(p) => <Input {...p} placeholder="support-backend" maxLength={60} autoComplete="off" />}</Field></div>
        <SubmitButton pendingText="Creating">Create key</SubmitButton>
      </form>
      {state.error && <div className="mt-4"><FormMessage>{state.error}</FormMessage></div>}
      {state.key && (
        <div role="status" className="mt-5 rounded bg-ok-soft p-5">
          <p className="font-bold text-ok">Copy this key now. It is not shown again.</p>
          <p className="mt-2 font-mono text-sm break-all">{state.key}</p>
          <div className="mt-3"><CopyButton text={state.key} label="Copy key" /></div>
        </div>
      )}
    </div>
  );
}

export function RevokeKey({ id, name }: { id: string; name: string }) {
  const [sure, setSure] = useState(false);
  const [revoking, startRevoking] = useTransition();
  return sure
    ? <span className="flex flex-wrap gap-2"><Button size="sm" disabled={revoking} className="bg-danger hover:bg-danger hover:brightness-90" onClick={() => startRevoking(() => revokeKeyAction(id))}>{revoking ? "Revoking" : "Revoke for good"}</Button><Button size="sm" variant="outline" disabled={revoking} onClick={() => setSure(false)}>Keep it</Button></span>
    : <Button size="sm" variant="outline" aria-label={`Revoke ${name}`} onClick={() => setSure(true)}>Revoke</Button>;
}
