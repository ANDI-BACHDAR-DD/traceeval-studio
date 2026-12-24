import type { ReactNode } from "react";
import { DashboardNav } from "@/components/dashboard-nav";
import { Logo } from "@/components/logo";
import { SignOut } from "@/components/sign-out";
import { SiteFooter } from "@/components/site-footer";
import { requireMember } from "@/lib/auth";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { profile } = await requireMember();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5 sm:px-8">
          <Logo href="/dashboard" />
          <span className="ml-auto hidden truncate text-muted sm:block">{profile.fullName}</span>
          <span className="ml-auto sm:ml-0"><SignOut /></span>
        </div>
        <DashboardNav />
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8">{children}</main>
      <SiteFooter />
    </div>
  );
}
