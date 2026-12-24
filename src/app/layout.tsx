import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie — Safe Food Ordering over MCP',
  description:
    'Order food safely from 6 Indian cities via Twiggy Genie or any MCP-capable assistant.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] text-lg font-bold text-white shadow-sm">
                T
              </span>
              <div className="leading-tight">
                <div className="text-base font-extrabold tracking-tight text-[var(--ink)]">
                  Twiggy <span className="text-[var(--accent)]">Genie</span>
                </div>
                <div className="text-[11px] font-medium text-[var(--muted)]">
                  Safe MCP Food Ordering
                </div>
              </div>
            </Link>
            <nav className="flex items-center gap-2 sm:gap-4 text-sm font-medium">
              <Link
                href="/"
                className="rounded-lg px-3 py-1.5 text-[var(--ink)] hover:bg-[var(--accent-soft)] transition"
              >
                Chat
              </Link>
              <Link
                href="/profile"
                className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition"
              >
                Profile &amp; MCP Token
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
