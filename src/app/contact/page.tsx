import Link from "next/link";
import ContactForm from "@/components/ContactForm";

export const metadata = {
  title: "Report & Request — Constella",
  description:
    "Report a spoiler or data issue, request a series, or contact Constella. Messages become tickets reviewed by the admin team.",
};

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { topic } = await searchParams;
  const initialTopic = typeof topic === "string" ? topic : undefined;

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
            Community &amp; Audit
          </p>
        </div>

        <h1 className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Report &amp; Request
        </h1>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">
          Use this form to report a spoiler or data issue, request a series, or ask a question.
          Required fields are marked with *. Every submission becomes a ticket in the admin
          queue — if you include your email, we can reply to it directly.
        </p>

        <div className="mt-8 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-5 sm:p-7">
          <ContactForm initialTopic={initialTopic} />
        </div>
      </div>
    </div>
  );
}
