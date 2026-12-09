import SitePageView from "@/components/SitePageView";
import { DEFAULT_DMCA_CONTENT } from "@/lib/site-page";

export const revalidate = 300;

export const metadata = {
  title: "Copyright & DMCA Policy — Constella",
  description: "Constella copyright notice, attribution policy, and DMCA takedown instructions.",
};

export default function DmcaPage() {
  return (
    <SitePageView
      slug="dmca"
      fallback={DEFAULT_DMCA_CONTENT}
      eyebrow="Legal & Copyright"
      updatedLabel="Last updated: December 2026"
    />
  );
}
