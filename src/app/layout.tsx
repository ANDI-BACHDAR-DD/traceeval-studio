import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const site = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const description = "A studio for teams of AI agents: every step is recorded, and risky tool calls wait until a person says yes.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "TraceEval Studio: agents that ask first", template: "%s | TraceEval Studio" },
  description,
  openGraph: { type: "website", locale: "en_US", siteName: "TraceEval Studio", description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
