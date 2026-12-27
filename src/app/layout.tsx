import type { Metadata, Viewport } from "next";
import { Big_Shoulders, Public_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { SITE } from "../web/site.ts";
import "./globals.css";

const display = Big_Shoulders({ subsets: ["latin"], weight: "800", variable: "--font-display", display: "swap", fallback: ["Stand-in Impact", "Stand-in Arial"], adjustFontFallback: false });
const text = Public_Sans({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-text", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: "Carryover: Outlook events in Google Calendar", template: "%s · Carryover" },
  description: SITE.description,
  openGraph: { type: "website", siteName: "Carryover", url: "/", title: "Sent to Outlook. Lands in Google.", description: SITE.description },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
