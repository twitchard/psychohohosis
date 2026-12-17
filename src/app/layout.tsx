import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Psychohohosis",
  description:
    "Twelve voice-agent advent challenges, Dec 13–24. Talk your way past Santa, the Grinch, Frosty, and friends — powered by Gemini Live Duplex.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-zinc-50 text-zinc-900 antialiased">
        <header className="border-b border-zinc-200 bg-white">
          <div className="mx-auto max-w-3xl px-4 py-4">
            <a href="/" className="text-xl font-extrabold tracking-tight text-red-700">
              🎄 Psychohohosis
            </a>
          </div>
        </header>
        <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
        <footer className="mx-auto max-w-3xl px-4 pb-8 text-center text-xs text-zinc-500">
          Powered by Gemini Live Duplex (gemini-live-duplex-1) · Voice sessions
          are billed per minute — see README.md · No account needed; attempt
          history lives in your browser only.
        </footer>
      </body>
    </html>
  );
}
