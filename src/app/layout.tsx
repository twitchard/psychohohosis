import type { Metadata } from "next";
import { Caveat } from "next/font/google";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import "./globals.css";

const hand = Caveat({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-hand",
});

export const metadata: Metadata = {
  title: "Psychohohosis",
  description:
    "Holiday-themed voice challenges, powered by Gemini Live Duplex 1.",
  openGraph: {
    title: "Psychohohosis",
    description:
      "Holiday-themed voice challenges, powered by Gemini Live Duplex 1.",
    url: "https://psychohohosis.com",
    siteName: "Psychohohosis",
    type: "website",
    images: [
      {
        url: "https://psychohohosis.com/og-image.png",
        width: 1200,
        height: 630,
        alt: "Psychohohosis — holiday voice challenges",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Psychohohosis",
    description:
      "Holiday-themed voice challenges, powered by Gemini Live Duplex 1.",
    images: ["https://psychohohosis.com/og-image.png"],
  },
};

/** The wordmark: psycHoHoHo!sis, with the Ho Ho Ho as a red/green splash. */
function Wordmark() {
  return (
    <a
      href="/"
      className="font-hand text-5xl font-bold tracking-tight text-[#26221d]"
    >
      psyc
      <span className="text-[#b3261e]">Ho</span>
      <span className="text-[#2e7d32]">Ho</span>
      <span className="text-[#b3261e]">Ho</span>
      <span className="text-[#b3261e]">!</span>
      sis
    </a>
  );
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={hand.variable}>
      <body className="asylum-wall min-h-screen text-zinc-900 antialiased">
        <ClientErrorReporter />
        <header className="mx-auto max-w-3xl px-4 pt-8 pb-2 text-center">
          <Wordmark />
        </header>
        <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
