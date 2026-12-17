import type { Metadata } from "next";
import { Caveat } from "next/font/google";
import "./globals.css";

const hand = Caveat({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-hand",
});

export const metadata: Metadata = {
  title: "Psychohohosis",
  description:
    "Eleven voice-agent advent challenges, Dec 13–23. Talk your way past Santa, the Grinch, Frosty, and friends — powered by Gemini Live Duplex.",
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
        <header className="mx-auto max-w-3xl px-4 pt-8 pb-2 text-center">
          <Wordmark />
        </header>
        <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
