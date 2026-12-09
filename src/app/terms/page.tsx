import SitePageView from "@/components/SitePageView";
import { DEFAULT_TERMS_CONTENT } from "@/lib/site-page";

export const revalidate = 300;

export const metadata = {
  title: "Terms of Service — Constella",
  description: "Terms and conditions governing the use of Constella.",
};

export default function TermsPage() {
  return (
    <SitePageView
      slug="terms"
      fallback={DEFAULT_TERMS_CONTENT}
      eyebrow="Legal & Terms"
      updatedLabel="Last updated: December 2026"
    />
  );
}
