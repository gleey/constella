"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function Navbar() {
  const pathname = usePathname();
  const isMediaPage = pathname?.startsWith("/media/") ?? false;

  const links = [
    { href: "/", label: "Home", mobileLabel: "Home" },
    { href: "/#catalog", label: "Catalog", mobileLabel: "Catalog" },
    { href: "/about", label: "About", mobileLabel: "About" },
    { href: "/methodology", label: "Methodology", mobileLabel: "Method" },
  ];

  return (
    <nav
      className={`${isMediaPage ? "hidden sm:block" : ""} sticky top-0 z-40 border-b border-white/5 bg-[#0A0B0D]/80 backdrop-blur-xl`}
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center gap-2 sm:gap-7">
        {/* Logo + links */}
        <Link href="/" className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-gradient-to-br from-[#6366f1] to-[#8b5cf6] text-white flex items-center justify-center text-xs sm:text-[13px] font-black shadow-lg shadow-indigo-950/40 ring-1 ring-white/10">
            C
          </span>
          <span className="text-white font-bold tracking-tight text-[15px] sm:text-lg">
            Constella
          </span>
        </Link>

        {/* Mobile: compact links fit without clipping; scroll fallback for very narrow screens */}
        <div className="flex items-center gap-0.5 sm:gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`px-2 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-sm font-medium whitespace-nowrap transition-colors shrink-0 ${pathname === l.href
                  ? "bg-white/5 text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:text-slate-200 hover:bg-white/5"
                }`}
            >
              <span className="sm:hidden">{l.mobileLabel}</span>
              <span className="hidden sm:inline">{l.label}</span>
            </Link>
          ))}
        </div>
      </div>
    </nav>
  );
}
