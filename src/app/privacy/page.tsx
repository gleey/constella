import SitePageView from "@/components/SitePageView";
import { DEFAULT_PRIVACY_CONTENT } from "@/lib/site-page";

export const revalidate = 300;

export const metadata = {
  title: "Privacy Policy — Constella",
  description: "How Constella protects your privacy and handles your data.",
};

export default function PrivacyPage() {
  return (
    <SitePageView
      slug="privacy"
      fallback={DEFAULT_PRIVACY_CONTENT}
      eyebrow="Privacy & Data"
      updatedLabel="Last updated: December 2026"
    />
  );
}
