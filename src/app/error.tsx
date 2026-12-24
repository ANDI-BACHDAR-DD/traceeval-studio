"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-24">
      <h1 className="text-4xl font-bold tracking-tight">This page could not be loaded</h1>
      <p className="mt-3 text-lg text-muted">Nothing you saved is lost. Reload the page. If it fails again, wait a few minutes.</p>
      <Button className="mt-6" onClick={reset}>Reload</Button>
    </main>
  );
}
