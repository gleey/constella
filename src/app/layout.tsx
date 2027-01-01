import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

function resolveMetadataBase(): URL {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || "").trim();
  try {
    return new URL(raw || "https://constella.app");
  } catch {
    return new URL("https://constella.app");
  }
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: "Constella",
  description:
    "Explore manga & manhwa character relationships chapter by chapter, without spoilers",
  openGraph: {
    title: "Constella — Zero-Spoiler Character Map",
    description:
      "Explore manga & manhwa character relationships chapter by chapter, without spoilers",
    type: "website",
    siteName: "Constella",
  },
  twitter: {
    card: "summary_large_image",
    title: "Constella — Zero-Spoiler Character Map",
    description:
      "Explore manga & manhwa character relationships chapter by chapter, without spoilers",
  },
  icons: {
    icon: [
      { url: "/brand/constella-icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    apple: "/brand/constella-icon.svg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased dark`}
    >
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)]">
        <Navbar />
        <main className="flex-1 flex flex-col">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
