/**
 * Editable static pages (About, etc.) managed from the admin dashboard.
 * Content is stored as plain text; blank lines separate paragraphs.
 */

export const SITE_PAGE_SLUGS = ["about", "methodology", "dmca", "privacy", "terms"] as const;

export type SitePageSlug = (typeof SITE_PAGE_SLUGS)[number];

export function isSitePageSlug(value: string): value is SitePageSlug {
  return (SITE_PAGE_SLUGS as readonly string[]).includes(value);
}

export const DEFAULT_ABOUT_CONTENT = {
  title: "About Constella",
  content: `Constella is a zero-spoiler character map for manhwa and manga. Pick a chapter and the graph only shows what a reader is allowed to know at that point of the story.

Every character, relationship, status, and faction carries a chapter range. Nothing from later chapters leaks into an earlier view, so you can explore cast connections without ruining the story for yourself.

The catalog is pulled automatically from AniList. Character lore is enriched from public wiki sources and reviewed before it is published.

Use the chapter slider to travel through the story, click any node to read a bio and its relations, and search for a character even if they have not appeared yet.

All text from fallback sources (Wikipedia and Kitsu) passes through the same AI extraction pipeline as Fandom wikitext, so chapter boundaries are enforced identically. Raw copyrighted prose is never republished — only structured extracted facts are stored.

Constella is an independent fan project. All artwork, titles, and character names belong to their respective creators and publishers.`,
} as const;

export const DEFAULT_METHODOLOGY_CONTENT = {
  title: "Methodology & Architecture",
  content: `Constella solves a widespread frustration among manga and manhwa readers: exploring character backgrounds and relations without accidentally encountering devastating plot spoilers.

1. Two-Layer Zero-Spoiler Guarantee
Most fan wikis show characters' final statuses and latest relationships on their primary profile pages. Constella implements a two-tier protection model:
- Server-Side Database Boundary: Every character node, relational edge, and faction affiliation is bounded by discrete chapter ranges (validFrom and validUntil). The API filters records deterministically in PostgreSQL queries. Data belonging to future chapters is never returned over the network, making inspect-element spoiler leaks physically impossible.
- Dynamic Graph Recomputation: In the browser, our Cytoscape.js canvas re-renders nodes and edges in real-time as the reader shifts the chapter slider, visualizing character revelations in lockstep with the reader's actual reading progress.

2. Three-Tier Ingestion & Lore Enrichment Pipeline
Data in Constella is structured across three verified tiers:
- Tier 1 (Canonical Discovery): Series titles, total chapter counts, covers, genres, and publication status are ingested directly via AniList GraphQL API. AniList reports no chapter count for series that are still releasing, so the live count is resolved from MangaUpdates, with Kitsu supplying the release status and an exact identity check through its anilist/manga mapping.
- Tier 2 (Character Profiles & Cast): Base character lists, aliases, and visual representations are retrieved from Fandom Community Wikis under Creative Commons Attribution-ShareAlike (CC-BY-SA). Dedicated wikis are discovered through Fandom's official unified search service rather than by guessing subdomains. When a series has no adequate Fandom wiki, the pipeline falls back to Wikipedia character articles (CC BY-SA 4.0) and the Kitsu character database.
- Tier 3 (Relational Synthesis & AI-Assisted Tagging): Intricate interpersonal dynamics (alliances, betrayals, rivalries, family trees, secret identities) are extracted from wiki story summaries using a resilient multi-provider LLM chain (Gemini, Groq, OpenRouter). Every relationship is assigned explicit validity intervals and held in an administrative review queue before publication.

3. Community Auditing & Open Verification
Because storytelling evolves across hundreds of chapters and scanlations, our administrative curation is complemented by community oversight. Readers can report discrepancies or misaligned chapter boundaries directly to our GitHub tracker.`,
} as const;

export const DEFAULT_DMCA_CONTENT = {
  title: "Copyright & DMCA Policy",
  content: `Constella respects the intellectual property of creators, publishers, scanlation teams, and community wiki contributors. This page explains what we host, what we deliberately never host, and how to file a copyright or DMCA takedown request.

1. What Constella Stores
Constella is a chapter-aware character relationship map. Our database holds structured facts — character names, aliases, portrait URLs, debut and last-appearance chapters, relationship types, and short summaries of character arcs.
- We do not host, mirror, or link to manga/manhwa chapters, page images, raw scans, scanlation releases, or any full copyrighted text.
- We do not reprint wiki articles. Only extracted, structured facts and short original summaries are stored, never the source prose.
- Cover artwork and character portraits are hotlinked from the original provider's CDN (AniList, Fandom) and remain the property of their creators and publishers.

2. Attribution & Source Licensing
- Series metadata, covers, and release status: AniList GraphQL API.
- Character lore: Fandom community wikis under CC BY-SA 3.0, with per-source attribution on our About page.
- Fallback character sources: Wikipedia (CC BY-SA 4.0), Kitsu, MangaUpdates, and MangaDex public APIs.
Derivative structured data inherits the attribution and share-alike obligations of its source. If you believe attribution is missing or incorrect, tell us and we will correct it.

3. Filing a DMCA / Copyright Takedown Notice
Send a written notice through our GitHub tracker (https://github.com/gleey/constella/issues) with "[DMCA]" in the title, or by email to constellamap@gmail.com. Include:
- Identification of the copyrighted work you claim is infringed (title, publisher, and your relationship to it).
- The exact Constella URL(s) or character entries at issue.
- A description of the material you want removed or corrected.
- Your name, and an email address where we can reach you.
- A statement that you have a good-faith belief the use is not authorized, and that the information in your notice is accurate and made under penalty of perjury.
- Your physical or electronic signature.

4. Our Response
We review every complete notice within 7 business days. Valid requests result in removal of the disputed summaries or records, or correction of attribution, at our discretion. Because chapter scans are never hosted here, requests concerning scan files themselves should be directed to the sites that host them.
Incomplete notices (missing the material location or proof of ownership) may be returned for clarification before action is taken.

5. Counter-Notification
If you believe material was removed in error, reply to the same thread with an explanation, the specific entry, and your contact details. We restore content when the original claim is shown to be mistaken or withdrawn.

6. Trademark Notice
"Constella" refers only to this independent project. All series titles, character names, logos, and artwork are trademarks and copyrights of their respective owners and are used here for identification and commentary purposes only. No ownership or endorsement is implied.`,
} as const;

export const DEFAULT_PRIVACY_CONTENT = {
  title: "Privacy Policy",
  content: `Constella is built so that reading a character map requires no account, no personal information, and no tracking. This policy describes the small amount of data the service does handle.

1. What We Collect From Readers
- No reader accounts. There is no sign-up, and we never ask for your name, email, or payment details.
- No advertising or analytics trackers. We do not run third-party ad networks, pixel trackers, or behavioral profiling scripts.
- Reading progress stays on your device. Your selected chapter, filters, and display preferences live in your browser's local storage and are never sent to our servers as a profile.
- Technical request logs. Like most web services, our host may record IP address, user agent, requested URL, and timestamp for security and debugging. These logs are not used to identify readers and are rotated automatically.

2. Administrator Data
The admin dashboard requires a password and issues an HttpOnly signed session cookie used solely to authenticate administrative requests. Admin actions (sync runs, edits, reviews) are logged with timestamps for auditability. This cookie is never set for ordinary readers.

3. Third-Party Services
Server-side processes contact public data providers — AniList, Fandom, Wikipedia, Kitsu, MangaUpdates, and MangaDex — to refresh the catalog. Those requests originate from our server, not your browser, and contain no information about you.
Character and cover images are loaded in your browser directly from the original provider's CDN (for example anilist.co and fandom.com). When that happens your browser makes a request to that provider, which is governed by their own privacy policy.

4. AI Processing
Character summaries are produced with large language model providers (Gemini, Groq, OpenRouter). Only public wiki text and character names are sent to those providers — never reader data, never admin credentials.

5. Cookies and Local Storage
- Readers: no cookies are set by Constella. Local storage is used only for your own viewing preferences.
- Administrators: one session cookie, strictly necessary for authentication, marked HttpOnly and SameSite.

6. Data Retention and Security
Catalog and lore records are public reference data and are retained indefinitely. Sync and audit logs are pruned on a rolling 30-day schedule. Administrative endpoints are password protected, served over HTTPS, and excluded from search indexing.

7. Children's Privacy
Constella is a general-audience reference tool and does not knowingly collect personal information from anyone, including children under 13.

8. Your Rights
Because we hold no reader profiles, there is normally nothing for us to export or delete about you. If you believe we hold personal data about you, contact us and we will investigate and remove it.

9. Changes and Contact
Material changes to this policy are posted on this page with an updated description. Questions or privacy requests: open an issue at https://github.com/gleey/constella/issues or email constellamap@gmail.com.`,
} as const;

export const DEFAULT_TERMS_CONTENT = {
  title: "Terms of Service",
  content: `By accessing Constella you agree to these terms. If you do not agree, please do not use the service.

1. The Service
Constella provides a chapter-bounded character relationship map for manga and manhwa. It is a free reference tool offered on an as-available basis, without any requirement to register or pay.

2. Acceptable Use
You agree not to:
- Scrape, crawl, or bulk-download the site or its API at a rate that degrades service for others, or attempt to bypass caching and rate limits.
- Attempt to access administrative endpoints, other users' data, or non-public infrastructure.
- Use the service to violate any law, or to infringe the rights of creators, publishers, or other third parties.
- Republish our database wholesale as a competing dataset without preserving the attribution and share-alike terms of the underlying sources.
Reasonable personal, educational, and research use — including sharing links and screenshots with attribution — is welcome.

3. Intellectual Property
Series titles, character names, cover art, and portraits belong to their respective creators and publishers and are shown for identification and commentary. Structured character facts are derived from community sources under CC BY-SA licenses, which continue to apply to derivative use. See our Copyright & DMCA Policy for takedown requests.

4. Accuracy and Spoilers
We work hard to keep chapter boundaries correct, but character lore is aggregated and AI-assisted, and community sources disagree at times. Content is provided for reference only and may contain errors, omissions, or unintended spoilers. Chapter numbering follows the numbering system indicated on each series page and may differ from another translation's numbering.

5. No Warranty
The service is provided "as is" and "as available", without warranties of any kind, express or implied, including accuracy, availability, fitness for a particular purpose, and non-infringement. We do not warrant uninterrupted or error-free operation.

6. Limitation of Liability
To the maximum extent permitted by law, Constella and its maintainers are not liable for indirect, incidental, consequential, or special damages arising from your use of, or inability to use, the service, including reliance on any character or storyline information presented here.

7. Third-Party Links and APIs
We link to and depend on third-party providers (AniList, Fandom, Wikipedia, Kitsu, MangaUpdates, MangaDex, and GitHub). We are not responsible for their content, availability, or terms, which apply independently to your use of those services.

8. Termination and Changes
We may suspend or discontinue the service, or restrict access that violates these terms, at any time without notice. These terms may be revised; the version posted on this page applies from the moment it is published.

9. Contact
Questions about these terms: https://github.com/gleey/constella/issues or constellamap@gmail.com.`,
} as const;
