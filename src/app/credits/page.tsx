import Link from "next/link";

export const metadata = {
  title: "Credits — Constella",
  description:
    "Credits and attribution for Constella's data sources: AniList, Fandom wikis, Wikipedia, Kitsu, Tenrai, jikan-edge, MyAnimeList, Shikimori, MangaUpdates, and MangaDex.",
};

const extLinkCls =
  "text-slate-200 font-medium underline underline-offset-2 hover:text-indigo-300 transition-colors";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-6 space-y-2">
      <h2 className="text-base font-semibold text-white">{title}</h2>
      <div className="text-sm text-slate-400 leading-relaxed space-y-2">{children}</div>
    </section>
  );
}

export default function CreditsPage() {
  return (
    <div className="min-h-screen bg-[#0A0B0D] aurora text-slate-100">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 sm:py-20">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-slate-200 transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back to home
        </Link>

        <div className="mt-8 flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-indigo-400" />
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#818cf8]">
            Attribution
          </p>
        </div>

        <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">Credits</h1>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">
          Constella wouldn&apos;t exist without the people and projects behind every series.
        </p>

        <div className="mt-8 space-y-4">
          <Section title="Series metadata & covers">
            <p>
              Series titles, cover artwork, genres, and release statuses come from the{" "}
              <a href="https://anilist.co" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                AniList GraphQL API
              </a>
              .
            </p>
            <p>
              Live chapter counts for ongoing series come from the{" "}
              <a href="https://api.mangaupdates.com" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                MangaUpdates API
              </a>{" "}
              with the{" "}
              <a href="https://api.mangadex.org/docs/" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                MangaDex API
              </a>{" "}
              as outage fallback.
            </p>
          </Section>

          <Section title="Character lore & wikis">
            <p>
              Character lore, relationships, and story progression are aggregated from community
              Fandom wikis under the{" "}
              <a
                href="https://creativecommons.org/licenses/by-sa/3.0/"
                target="_blank"
                rel="noopener noreferrer"
                className={extLinkCls}
              >
                CC-BY-SA 3.0 License
              </a>
              .
            </p>
            <p>
              Fallback character sources:{" "}
              <a href="https://en.wikipedia.org" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                Wikipedia
              </a>{" "}
              (CC-BY-SA 4.0), the{" "}
              <a href="https://kitsu.io" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                Kitsu API
              </a>
              , the{" "}
              <a href="https://tenrai.org" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                Tenrai
              </a>{" "}
              and{" "}
              <a href="https://jikan.lucashdo.com" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                jikan-edge
              </a>{" "}
              MyAnimeList mirrors,{" "}
              <a href="https://myanimelist.net" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                MyAnimeList
              </a>
              ,{" "}
              <a href="https://shikimori.io" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                Shikimori
              </a>
              , and{" "}
              <a href="https://bangumi.tv" target="_blank" rel="noopener noreferrer" className={extLinkCls}>
                Bangumi
              </a>{" "}
              (roster portraits only, opt-in). Sources that forbid commercial or derivative reuse
              (e.g. Namu Wiki, TV Tropes) are deliberately excluded from the automated pipeline.
            </p>
          </Section>

          <Section title="Community">
            <p>
              Admins and every visitor who reports a spoiler, flags incorrect data, or suggests a
              series — thank you. Constella is a non-commercial fan project maintained by its
              community.
            </p>
          </Section>

          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-6 space-y-3">
              <h2 className="text-base font-semibold text-white">Report &amp; Request</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Found a spoiler leak, wrong data, or a series we should add? Open a ticket and the
                admin team will review it.
              </p>
              <Link
                href="/contact"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-semibold shadow-lg shadow-indigo-950/40 hover:brightness-110 transition"
              >
                Open a ticket
              </Link>
            </section>

            <section className="rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-6 space-y-3">
              <h2 className="text-base font-semibold text-white">Contact</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                General questions or anything else? Send us a ticket — include your email if
                you&apos;d like a reply.
              </p>
              <Link
                href="/contact?topic=other"
                className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 text-sm font-semibold text-slate-200 transition"
              >
                Contact us
              </Link>
            </section>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            All manhwa/manga artworks, titles, and trademarks belong to their respective creators
            and publishers.
          </p>
        </div>
      </div>
    </div>
  );
}
