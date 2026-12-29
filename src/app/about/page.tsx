import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { DEFAULT_ABOUT_CONTENT } from "@/lib/site-page";

export const revalidate = 300;

export const metadata = {
  title: "About — Constella",
  description:
    "How Constella keeps character maps spoiler-free and where its data comes from.",
};

export default async function AboutPage() {
  let page: { title: string; content: string } = DEFAULT_ABOUT_CONTENT;

  try {
    const stored = await prisma.sitePage.findUnique({ where: { slug: "about" } });
    if (stored) {
      page = { title: stored.title, content: stored.content };
    }
  } catch (error) {
    console.error("Failed to load about page:", error);
  }

  const paragraphs = page.content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <div className="min-h-screen bg-[#0A0B0D] aurora text-slate-100">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 sm:py-20">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-slate-200 transition-colors"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="w-4 h-4"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back to home
        </Link>

        <p className="mt-8 text-xs font-semibold uppercase tracking-[0.2em] text-[#818cf8]">
          About the project
        </p>
        <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">
          {page.title}
        </h1>

        <div className="mt-8 space-y-5 text-[15px] leading-7 text-slate-300">
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </div>

        {/* Data source attribution & licensing (required) */}
        <div className="mt-10 rounded-2xl bg-[#0e1626]/80 ring-1 ring-white/10 p-6 sm:p-7 space-y-5">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-400" />
            <h2 className="text-base font-bold text-white tracking-tight">
              Data Sources &amp; Licensing
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            {/* AniList Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">AniList GraphQL API</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  Metadata
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Full credit to the{" "}
                <a
                  href="https://anilist.co"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300 underline underline-offset-2 font-medium"
                >
                  AniList API
                </a>{" "}
                for official title metadata, cover artwork, genres, country of origin, and release status for manhwa &amp; manga.
              </p>
            </div>

            {/* Fandom Wiki Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">Fandom Community Wikis</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  CC-BY-SA 3.0
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Full credit to the fan communities on Fandom Wikis for character biography text and storyline summaries, used under the{" "}
                <a
                  href="https://creativecommons.org/licenses/by-sa/3.0/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:text-emerald-300 underline underline-offset-2 font-medium"
                >
                  Creative Commons Attribution-ShareAlike (CC-BY-SA 3.0)
                </a>
                .
              </p>
            </div>

            {/* Wikipedia Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">Wikipedia</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 border border-sky-500/30">
                  CC-BY-SA 4.0
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Fallback character source: &quot;List of ... characters&quot; articles and the character sections of series articles, used when a Fandom wiki is insufficient, under the{" "}
                <a
                  href="https://creativecommons.org/licenses/by-sa/4.0/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline underline-offset-2 font-medium"
                >
                  Creative Commons Attribution-ShareAlike (CC-BY-SA 4.0)
                </a>
                .
              </p>
            </div>

            {/* Kitsu Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">Kitsu API</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 border border-violet-500/30">
                  Public API
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Fallback source for per-media character rosters, alternative names, character portraits, and short bios, plus live chapter counts, release status, and series identity verification via the{" "}
                <span className="font-mono text-[11px]">anilist/manga</span> mapping —{" "}
                <a
                  href="https://kitsu.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-violet-400 hover:text-violet-300 underline underline-offset-2 font-medium"
                >
                  Kitsu
                </a>
                . Used through the free public API under the{" "}
                <a
                  href="https://kitsu.io/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-violet-400 hover:text-violet-300 underline underline-offset-2 font-medium"
                >
                  Kitsu Terms of Service
                </a>
                ; Kitsu does not declare a formal data license (community database, Apache-2.0 licensed backend).
              </p>
            </div>

            {/* MyAnimeList / Tenrai / jikan-edge Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">MyAnimeList (Tenrai &amp; jikan-edge)</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300 border border-blue-500/30">
                  Public API
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Fallback character portraits and names when AniList, Fandom, and Kitsu have no match, sourced from MyAnimeList through{" "}
                <a
                  href="https://tenrai.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2 font-medium"
                >
                  Tenrai
                </a>{" "}
                and{" "}
                <a
                  href="https://jikan.lucashdo.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2 font-medium"
                >
                  jikan-edge
                </a>
                , plus opt-in MyAnimeList roster pages. Character data remains the property of MyAnimeList and its contributors.
              </p>
            </div>

            {/* MangaUpdates Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">MangaUpdates API</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Public API
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Current chapter counts for ongoing series when AniList provides none (AniList reports{" "}
                <span className="font-mono text-[11px]">chapters: null</span> for unfinished series) —{" "}
                <a
                  href="https://api.mangaupdates.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-amber-400 hover:text-amber-300 underline underline-offset-2 font-medium"
                >
                  MangaUpdates
                </a>
                . Used through the public API under MangaUpdates&apos; terms; its database is compiled by volunteer contributors and declares no formal data license.
              </p>
            </div>

            {/* MangaDex Credit */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">MangaDex API</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/30">
                  Public API
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Fallback chapter counts &amp; release status when MangaUpdates is unreachable (
                <span className="italic">outage</span>) — the chapter count is taken from the highest released scanlation chapter, with the same strict title identity verification —{" "}
                <a
                  href="https://api.mangadex.org/docs/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-rose-400 hover:text-rose-300 underline underline-offset-2 font-medium"
                >
                  MangaDex
                </a>
                . Used through the free public API under the{" "}
                <a
                  href="https://mangadex.org/compliance"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-rose-400 hover:text-rose-300 underline underline-offset-2 font-medium"
                >
                  MangaDex ToS
                </a>
                .
              </p>
            </div>

            {/* Bangumi Credit (opt-in roster/portrait only) */}
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">Bangumi API</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  Roster only
                </span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Opt-in fallback roster and character portraits from{" "}
                <a
                  href="https://bangumi.tv"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-cyan-400 hover:text-cyan-300 underline underline-offset-2 font-medium"
                >
                  Bangumi
                </a>{" "}
                via the public <span className="font-mono text-[11px]">api.bgm.tv/v0</span> API — names and images only, never story text or chapter fields, and only when a series has no characters from other sources. Its data is user-contributed and declares no formal reuse license.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-10 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-white">Keep exploring</h2>
          <p className="mt-2 text-sm text-slate-400">
            Jump into the catalog, pick a series, and move the chapter slider to
            see the cast as it is revealed.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/#catalog"
              className="px-4 py-2 rounded-full text-sm font-semibold bg-gradient-to-br from-[#6366f1] to-[#8b5cf6] text-white hover:brightness-110 transition"
            >
              Browse catalog
            </Link>
            <Link
              href="/"
              className="px-4 py-2 rounded-full text-sm font-medium text-slate-300 bg-white/5 ring-1 ring-white/10 hover:bg-white/10 transition"
            >
              Home
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
