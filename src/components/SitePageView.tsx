import Link from "next/link";
import { prisma } from "@/lib/prisma";

/**
 * Shared layout + text renderer for the editable static pages (legal pages).
 *
 * Content is plain text stored in SitePage and edited from /admin → Pages.
 * Blank lines separate paragraphs; a line starting with "N. " becomes a
 * numbered section header, and consecutive "- " lines become a bullet list.
 */

type Block =
  | { kind: "header"; num: string; text: string }
  | { kind: "bullets"; items: string[] }
  | { kind: "text"; text: string };

function parseBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  const lines = content.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    i++;
    if (!line) continue;

    const header = line.match(/^([0-9]+)\.\s+(.+)$/);
    if (header) {
      blocks.push({ kind: "header", num: header[1], text: header[2] });
      continue;
    }

    if (line.startsWith("- ")) {
      const items: string[] = [];
      let j = i - 1;
      while (j < lines.length && lines[j].trim().startsWith("- ")) {
        items.push(lines[j].trim().replace(/^-\s+/, ""));
        j++;
      }
      i = j;
      blocks.push({ kind: "bullets", items });
      continue;
    }

    const textLines = [line];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("- ") &&
      !/^[0-9]+\.\s+/.test(lines[i].trim())
    ) {
      textLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ kind: "text", text: textLines.join(" ") });
  }
  return blocks;
}

export default async function SitePageView({
  slug,
  fallback,
  eyebrow,
  updatedLabel,
}: {
  slug: string;
  fallback: { title: string; content: string };
  eyebrow: string;
  updatedLabel?: string;
}) {
  let page: { title: string; content: string } = fallback;

  try {
    const stored = await prisma.sitePage.findUnique({ where: { slug } });
    if (stored) page = { title: stored.title, content: stored.content };
  } catch (error) {
    console.error(`Failed to load ${slug} page:`, error);
  }

  const blocks = parseBlocks(page.content);

  return (
    <div className="min-h-screen bg-[#0b0f19] aurora text-slate-100">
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
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#818cf8]">{eyebrow}</p>
        </div>

        <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">{page.title}</h1>
        {updatedLabel && <p className="mt-2 text-xs text-slate-500">{updatedLabel}</p>}

        <div className="mt-8 space-y-6 text-[15px] leading-7 text-slate-300">
          {blocks.map((block, index) => {
            if (block.kind === "header") {
              return (
                <h2 key={index} className="pt-6 text-lg font-bold text-white flex items-start gap-2.5">
                  <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-500/15 text-indigo-400 text-sm font-bold ring-1 ring-indigo-500/25 shrink-0">
                    {block.num}
                  </span>
                  <span>{block.text}</span>
                </h2>
              );
            }
            if (block.kind === "bullets") {
              return (
                <ul key={index} className="space-y-2.5">
                  {block.items.map((item, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm text-slate-400 leading-relaxed">
                      <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-400/70 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={index} className="leading-relaxed text-slate-300 text-sm">
                {block.text}
              </p>
            );
          })}
        </div>

        <div className="mt-12 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-white">Related policies</h2>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <Link href="/dmca" className="px-3 py-1.5 rounded-full bg-white/5 ring-1 ring-white/10 text-slate-300 hover:bg-white/10 transition-colors">
              Copyright &amp; DMCA
            </Link>
            <Link href="/privacy" className="px-3 py-1.5 rounded-full bg-white/5 ring-1 ring-white/10 text-slate-300 hover:bg-white/10 transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms" className="px-3 py-1.5 rounded-full bg-white/5 ring-1 ring-white/10 text-slate-300 hover:bg-white/10 transition-colors">
              Terms of Service
            </Link>
            <Link href="/about" className="px-3 py-1.5 rounded-full bg-white/5 ring-1 ring-white/10 text-slate-300 hover:bg-white/10 transition-colors">
              About
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
