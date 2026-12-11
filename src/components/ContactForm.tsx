"use client";

import { useState } from "react";

const TOPICS = [
  { value: "spoiler", label: "Report a Spoiler" },
  { value: "data", label: "Report a Data Issue" },
  { value: "series", label: "Request a Series" },
  { value: "other", label: "Other / General Question" },
] as const;

const fieldClass =
  "w-full rounded-xl bg-[#0A0B0D] ring-1 ring-white/10 focus:ring-indigo-500/60 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition";

export default function ContactForm({ initialTopic }: { initialTopic?: string }) {
  const [topic, setTopic] = useState<string>(
    TOPICS.some((t) => t.value === initialTopic) ? initialTopic! : TOPICS[0].value,
  );
  const [series, setSeries] = useState("");
  const [chapter, setChapter] = useState("");
  const [details, setDetails] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [website, setWebsite] = useState(""); // honeypot — humans leave it empty
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: topic,
          seriesTitle: series.trim() || null,
          chapter: chapter.trim() ? Number(chapter) : null,
          message: details.trim(),
          replyEmail: replyTo.trim() || null,
          website,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  function resetForm() {
    setSent(false);
    setSeries("");
    setChapter("");
    setDetails("");
    setReplyTo("");
    setWebsite("");
    setError(null);
  }

  if (sent) {
    return (
      <div className="text-center py-6 space-y-4">
        <div className="mx-auto w-12 h-12 rounded-full bg-emerald-500/10 ring-1 ring-emerald-500/40 flex items-center justify-center">
          <svg className="w-6 h-6 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <div className="space-y-1.5">
          <p className="text-white font-semibold">Ticket received — thank you!</p>
          <p className="text-sm text-slate-400 leading-relaxed">
            Your message is in the admin queue. If you left an email above, we can reply to it directly.
          </p>
        </div>
        <button
          type="button"
          onClick={resetForm}
          className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 text-sm font-semibold text-slate-200 transition"
        >
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Honeypot — hidden from humans, catches simple bots */}
      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute -left-[9999px] top-auto h-px w-px opacity-0"
      />

      <div className="space-y-1.5">
        <label htmlFor="topic" className="block text-xs font-semibold text-slate-300">
          What is this about? *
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
          Message *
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
        <p className="text-right text-[11px] text-slate-500 tabular-nums">{details.length} / 4000 characters</p>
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

      {error && (
        <p className="rounded-lg bg-red-500/10 ring-1 ring-red-500/40 text-red-300 px-3.5 py-2.5 text-sm">
          Could not send: {error}
        </p>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={sending}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-semibold shadow-lg shadow-indigo-950/40 hover:brightness-110 disabled:opacity-60 transition"
        >
          {sending ? "Sending…" : "Send ticket"}
        </button>
        <p className="text-xs text-slate-500">
          Goes straight to our admin queue — no mail app needed.
        </p>
      </div>
    </form>
  );
}
