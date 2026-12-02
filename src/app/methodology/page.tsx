import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { DEFAULT_METHODOLOGY_CONTENT } from "@/lib/site-page";

export const revalidate = 300;

export const metadata = {
  title: "Methodology & Architecture — Constella",
  description:
    "How Constella achieves zero-spoiler safety and orchestrates its character relationship pipelines.",
};

export default async function MethodologyPage() {
  let page: { title: string; content: string } = DEFAULT_METHODOLOGY_CONTENT;

  try {
    const stored = await prisma.sitePage.findUnique({ where: { slug: "methodology" } });
    if (stored) {
      page = { title: stored.title, content: stored.content };
    }
  } catch (error) {
    console.error("Failed to load methodology page:", error);
  }

  // Parse content line-by-line so a numbered section header never swallows the
  // body text that follows it. Three block types:
  //   1. Header  — a line starting with "N. "  → numbered section <h2>
  //   2. Bullets — consecutive lines starting with "- " → <ul>
  //   3. Text    — everything else → <p>
  type Block =
    | { kind: "header"; num: string; text: string }
    | { kind: "bullets"; items: string[] }
    | { kind: "text"; text: string };

  const blocks: Block[] = [];
  {
    const lines = page.content.split("\n");
    let i = 0;
    while (i < lines.length) {
      const raw = lines[i];
      const line = raw.trim();
      i++;

      if (!line) continue;

      const headerMatch = line.match(/^([0-9]+)\.\s+(.+)$/);
      if (headerMatch) {
        blocks.push({ kind: "header", num: headerMatch[1], text: headerMatch[2] });
        continue;
      }

      if (line.startsWith("- ")) {
        const items: string[] = [];
        // Consume this and any consecutive bullet lines
        let j = i - 1;
        while (j < lines.length && lines[j].trim().startsWith("- ")) {
          items.push(lines[j].trim().replace(/^-\s+/, ""));
          j++;
        }
        i = j; // skip past the consumed bullet lines
        blocks.push({ kind: "bullets", items });
        continue;
      }

      // Plain paragraph: merge consecutive non-empty, non-structural lines so
      // authors can soft-wrap without creating multiple paragraphs.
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
  }

  return (
    <div className="min-h-screen bg-[#0b0f19] aurora text-slate-100">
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

        <div className="mt-8 flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#818cf8]">
            Technical Documentation
          </p>
        </div>

        <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">
          {page.title}
        </h1>

        <div className="mt-8 space-y-6 text-[15px] leading-7 text-slate-300">
          {blocks.map((block, index) => {
            if (block.kind === "header") {
              return (
                <h2
                  key={index}
                  className="pt-6 text-lg font-bold text-white flex items-center gap-2.5"
                >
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
                    <li
                      key={i}
                      className="flex items-start gap-2.5 text-sm text-slate-400 leading-relaxed"
                    >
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
      </div>
    </div>
  );
}
