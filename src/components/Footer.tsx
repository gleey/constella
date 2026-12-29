"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function Footer() {
  const currentYear = new Date().getFullYear();
  const pathname = usePathname();
  const isMediaPage = pathname?.startsWith("/media/") ?? false;

  return (
    <footer className={`${isMediaPage ? "hidden sm:block" : ""} w-full border-t border-white/5 bg-[#080c14] text-slate-400 text-xs mt-auto`}>
      {/* Main footer grid */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 lg:py-14">
        <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-4 md:gap-8 lg:gap-10">
          {/* Brand info */}
          <div className="col-span-2 space-y-3.5 md:col-span-1">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#6366f1] to-[#8b5cf6] text-white flex items-center justify-center text-xs font-black shadow-md shadow-indigo-950/40 ring-1 ring-white/10">
                C
              </span>
              <span className="text-white font-bold tracking-tight text-base">
                Constella
              </span>
            </Link>
            <p className="text-slate-400 text-xs leading-relaxed">
              Interactive zero-spoiler character relationship map for manga and manhwa. Explore character cast connections chapter-by-chapter without ruining plot twists.
            </p>
            <div className="pt-1 flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Zero-Spoiler Engine Active
              </span>
            </div>
          </div>

          {/* Quick Navigation */}
          <div className="space-y-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
              Navigation
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link href="/" className="hover:text-indigo-300 transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link href="/#catalog" className="hover:text-indigo-300 transition-colors">
                  Catalog & Exploration
                </Link>
              </li>
              <li>
                <Link href="/about" className="hover:text-indigo-300 transition-colors">
                  About Constella
                </Link>
              </li>
              <li>
                <Link href="/methodology" className="hover:text-indigo-300 transition-colors">
                  Methodology & Architecture
                </Link>
              </li>
              <li>
                <Link href="/credits" className="hover:text-indigo-300 transition-colors">
                  Credits
                </Link>
              </li>
              <li>
                <Link href="/dmca" className="hover:text-indigo-300 transition-colors">
                  DMCA Policy
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="hover:text-indigo-300 transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/terms" className="hover:text-indigo-300 transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>

          {/* Community & Feedback */}
          <div className="space-y-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
              Community &amp; Audit
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link href="/contact?topic=spoiler" className="hover:text-indigo-300 transition-colors">
                  Report Spoiler / Data Issue
                </Link>
              </li>
              <li>
                <Link href="/contact?topic=series" className="hover:text-indigo-300 transition-colors">
                  Request a Series
                </Link>
              </li>
              <li>
                <Link href="/contact?topic=other" className="hover:text-indigo-300 transition-colors">
                  Contact
                </Link>
              </li>
            </ul>
          </div>

          {/* Sources & Licensing Attribution */}
          <div className="col-span-2 space-y-3 md:col-span-1">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
              Data Attribution
            </h4>
            <ul className="flex flex-wrap gap-1.5 text-[11px]">
              {[
                { label: "AniList", href: "https://anilist.co" },
                { label: "Fandom", href: "https://www.fandom.com" },
                { label: "Wikipedia", href: "https://en.wikipedia.org" },
                { label: "Kitsu", href: "https://kitsu.io" },
                { label: "Tenrai (MyAnimeList)", href: "https://tenrai.org" },
                { label: "jikan-edge", href: "https://jikan.lucashdo.com" },
                { label: "MyAnimeList", href: "https://myanimelist.net" },
                { label: "Shikimori", href: "https://shikimori.io" },
                { label: "MangaUpdates", href: "https://www.mangaupdates.com" },
                { label: "MangaDex", href: "https://mangadex.org" },
                { label: "Bangumi", href: "https://bangumi.tv" },
              ].map((source) => (
                <li key={source.label}>
                  <a
                    href={source.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.04] ring-1 ring-white/10 text-slate-300 hover:text-indigo-300 hover:bg-white/[0.08] transition-colors"
                  >
                    {source.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom copyright notice */}
        <div className="mt-8 pt-6 border-t border-white/5 flex flex-col sm:flex-row items-center justify-between gap-4 text-slate-500 text-[11px]">
          <p>
            &copy; {currentYear} Constella. Non-commercial fan project.
          </p>
          <p className="text-center sm:text-right">
            All manhwa/manga artworks, titles, and trademarks belong to their respective creators and publishers.
          </p>
        </div>
      </div>
    </footer>
  );
}