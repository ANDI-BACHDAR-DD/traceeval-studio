"use client";

import { Switch as Radix } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Switch = ({ className, ...props }: ComponentProps<typeof Radix.Root>) => (
  <Radix.Root className={cn("inline-flex h-6 w-10 shrink-0 items-center rounded-full border border-[#8b8094] bg-paper p-0.5 transition-colors data-[state=checked]:border-brand data-[state=checked]:bg-brand disabled:opacity-55", className)} {...props}>
    <Radix.Thumb className="size-4.5 rounded-full bg-[#8b8094] transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-paper" />
  </Radix.Root>
);
