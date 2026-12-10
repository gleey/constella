"use client";

import { useState } from "react";

const CONTACT_EMAIL = "constellamap@gmail.com";

const TOPICS = [
  { value: "spoiler", label: "Report a Spoiler" },
  { value: "data", label: "Report a Data Issue" },
  { value: "series", label: "Request a Series" },
  { value: "other", label: "Other / General Question" },
] as const;

const fieldClass =
  "w-full rounded-xl bg-[#0b0f19] ring-1 ring-white/10 focus:ring-indigo-500/60 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition";

export default function ContactForm() {
  const [topic, setTopic] = useState<string>(TOPICS[0].value);
  const [series, setSeries] = useState("");
  const [chapter, setChapter] = useState("");
  const [details, setDetails] = useState("");
  const [replyTo, setReplyTo] = useState("");

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const topicLabel = TOPICS.find((t) => t.value === topic)?.label ?? "Message";
    const subject = `[Constella] ${topicLabel}${series.trim() ? `: ${series.trim()}` : ""}`;
    const body = [
      `Topic: ${topicLabel}`,
      series.trim() ? `Series: ${series.trim()}` : null,
      chapter.trim() ? `Chapter: ${chapter.trim()}` : null,
      "",
      details.trim(),
      "",
      replyTo.trim() ? `Reply to: ${replyTo.trim()}` : null,
    ]
      .filter((line) => line !== null)
      .join("\n");

    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-1.5">
        <label htmlFor="topic" className="block text-xs font-semibold text-slate-300">
          What is this about?
        </label>
        <select
          id="topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className={fieldClass}
        >
          {TOPICS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="series" className="block text-xs font-semibold text-slate-300">
            Series title
          </label>
          <input
            id="series"
            type="text"
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            placeholder="e.g. Tower of God"
            maxLength={160}
            className={fieldClass}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="chapter" className="block text-xs font-semibold text-slate-300">
            Chapter <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <input
            id="chapter"
            type="number"
            min={1}
            step={1}
            value={chapter}
            onChange={(e) => setChapter(e.target.value)}
            placeholder="e.g. 120"
            className={fieldClass}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="details" className="block text-xs font-semibold text-slate-300">
          Description
        </label>
        <textarea
          id="details"
          required
          rows={6}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Describe the spoiler, incorrect data, or the series you want added. Include links or screenshots if useful."
          maxLength={4000}
          className={`${fieldClass} resize-y`}
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="replyTo" className="block text-xs font-semibold text-slate-300">
          Your email <span className="font-normal text-slate-500">(optional, for a reply)</span>
        </label>
        <input
          id="replyTo"
          type="email"
          value={replyTo}
          onChange={(e) => setReplyTo(e.target.value)}
          placeholder="you@example.com"
          maxLength={160}
          className={fieldClass}
        />
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-semibold shadow-lg shadow-indigo-950/40 hover:brightness-110 transition"
        >
          Send via email
        </button>
        <p className="text-xs text-slate-500">
          Opens your mail app addressed to{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2">
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </div>
    </form>
  );
}