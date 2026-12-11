"use client";

import Link from "next/link";

/** Consistent "back to dashboard" button for admin subpages. */
export default function AdminBackButton({ className = "" }: { className?: string }) {
  const base =
    typeof window !== "undefined"
      ? `/${window.location.pathname.split("/").filter(Boolean)[0] || "admin"}`
      : "/admin";
  return (
    <Link
      href={base}
      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium ring-1 ring-white/10 transition-colors ${className}`}
    >
      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
      </svg>
      Back to Dashboard
    </Link>
  );
}
