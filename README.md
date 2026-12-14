# ✨ Constella — Spoiler-Free Dynamic Character & Story Map

> Platform web interaktif berbasis *temporal graph* yang menyajikan peta relasi karakter komik/novel (manga/manhwa) secara dinamis sesuai bab (*chapter*) terakhir yang dibaca pengguna — **menjamin zero-spoiler** tanpa risiko kebocoran alur cerita.

![Next.js](https://img.shields.io/badge/Next.js-16.4-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7.10-2D3748?logo=prisma)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Cytoscape.js](https://img.shields.io/badge/Cytoscape.js-3.34-FF6B6B?logo=javascript)
![Gemini AI](https://img.shields.io/badge/Google_Gemini-2.23-4285F4?logo=google)

---

## 🌌 Tentang Constella

Membaca serial manga/manhwa berdurasi panjang (seperti *Tower of God*, *Omniscient Reader's Viewpoint*, *Solo Leveling*, atau *The Beginning After the End*) sering kali membingungkan karena banyaknya karakter, perubahan aliansi faksi, atau kematian tokoh penting. Membuka situs wiki publik sering kali langsung merusak pengalaman membaca karena spoiler karakter di bab mendatang.

**Constella** (*Constellation of Characters*) memetakan hubungan antar-karakter layaknya rasi bintang:
- Hubungan, afiliasi, faksi, dan status kehidupan karakter **hanya menyala dan berubah** sesuai posisi *chapter slider* yang dipilih (serta mendukung *deep link* `?chapter=N`).
- Informasi temporal di masa depan tidak pernah dikirim ke browser pengguna.
- Dilengkapi otomatisasi katalog dari **AniList GraphQL** + **MangaUpdates / MangaDex / Kitsu** (jumlah bab & status rilis *live*), ekstraksi wikitext **Fandom MediaWiki** (dengan cadangan **Wikipedia**, **Kitsu**, dan **Jikan/MAL**), serta pemrosesan terstruktur melalui **rantai fallback AI 4-tahap** (**Google Gemini** → **Groq** → **OpenRouter** → **Gemini Gemma**).

---

## ✨ Fitur Utama

| Fitur | Deskripsi |
|---|---|
| **Zero-Spoiler Temporal Graph** | Node (karakter), edge (relasi), status, dan faksi disaring ketat di level database PostgreSQL. Karakter dengan debut terverifikasi (`debutKnown: true`) dibatasi `introducedAtChapter <= N`, data dengan `validFrom > N` **tidak pernah dikirim** ke client, dan karakter tanpa debut terverifikasi (`debutKnown: false`) ditandai garis putus-putus abu-abu (*Debut unknown*) tanpa fabrikasi bab. Dilengkapi **Temporal Deceased Visibility** (karakter yang wafat pada bab `D` tetap tampil pada bab `D` lalu otomatis disembunyikan mulai bab `D+1` kecuali ada status lanjutan/kebangkitan) serta badge *Last Appeared*. |
| **Two-Layer Protection System** | **Layer 1:** Filter keamanan chapter di backend (non-negotiable).<br>**Layer 2:** UI `isSensitive` `SpoilerToggle` (konten penting/twist disembunyikan di balik klik tombol reveal dan otomatis di-reset saat slider digeser). |
| **Intelligent Graph Canvas** | Visualisasi graf relasi interaktif berbasis **Cytoscape.js** dengan:<br>• **Chapter-Aware Layout (`layoutChapterGraph`)**: Jaringan karakter terhubung disusun dengan layout `cose` berpusat pada protagonis (`isProtagonist` berhalo emas di titik asal), sedangkan karakter tanpa relasi aktif dipisahkan ke grid ringkas (*No relations at this chapter*).<br>• **1 Garis per Pasangan & Kategori Warna**: Pasangan karakter digabung menjadi satu garis dengan prioritas tipe relasi spesifik (semua tipe aktif tampil di panel detail), diwarnai berdasarkan kategori (`Family`, `Friend / Ally`, `Enemy / Rival`, `Other`).<br>• **Quiet Edges at Rest**: Garis relasi dirender sangat tipis saat diam (`opacity: 0.08`, sensitif `0.10`) agar graf padat tetap bersih, lalu menyala penuh (`opacity: 1`) beserta labelnya saat node/edge dipilih.<br>• **Smart Edge Routing (`edgeBend`)**: Garis relasi tetap lurus bila jalur bersih dan melengkung (`unbundled-bezier`) hanya saat melewati node lain, termasuk *reroute* otomatis saat node digeser.<br>• **Responsif, Carousel & Deep Link**: Mendukung `?chapter=N`, tautan antar-seri `PREQUEL`/`SEQUEL` beserta reuse debut lintas seri, pintasan pencarian `/` atau `Ctrl/Cmd+K`, *bottom-sheet* mobile, serta *Featured Today* carousel tanpa ujung (*infinite seamless loop*) di beranda. |
| **Multi-Tier Ingestion Engine** | Pipeline bertingkat untuk mengisi database:<br>• **Tier 1:** Katalog AniList + resolusi bab *live* (MangaUpdates → MangaDex outage fallback → Kitsu) tanpa AI.<br>• **Tier 2:** Pencarian wiki Fandom (`unified-search` + cache subdomain persisten), paginasi kategori, parsing infobox deterministik — membaca HTML infobox terender (`action=parse`) lebih dulu untuk `First/Last Appearance` yang dihitung template wiki sebelum fallback ke parameter wikitext mentah (*no LLM* untuk relasi, debut & *last appearance*), serta fallback **Wikipedia**, **Kitsu**, dan **Jikan**.<br>• **Tier 3:** Ekstraksi lore terstruktur (deskripsi, status, faksi, relasi) via rantai AI ke `DraftIngestion` (review) atau langsung DB, dengan provenance per field. |
| **Resilient 4-Stage AI Fallback** | Ekstraksi lore terstruktur memakai rantai 4 penyedia otomatis:<br>1. **Google Gemini** (`gemini-3.5-flash`, `gemini-3.5-flash-lite`, dll.)<br>2. **Groq API** (`openai/gpt-oss-120b`, `llama-3.3-70b-versatile`)<br>3. **OpenRouter API** (`openrouter/free`)<br>4. **Gemini Gemma** (`gemini/gemma-4-31b-it`, `gemini/gemma-4-26b-a4b-it`)<br>Dilengkapi penjaga *description bleed* agar deskripsi antar-karakter tidak saling tertukar serta cakupan relasi lintas arc. |
| **Name Resolution & Deduplication** | Algoritma pencocokan nama otomatis (*case-insensitive*, *alias matching*, *romanization deduplication*) untuk memetakan nama hasil ekstraksi LLM ke tabel karakter, lengkap dengan antrean `UNRESOLVED` untuk verifikasi admin. |
| **Admin Auth, CMS & Monitoring** | Autentikasi **username + password** (`scrypt` hash) di `/admin/login` dengan cookie sesi bertanda tangan HMAC-SHA256 `httpOnly` (30 hari), pembatasan percobaan login per IP, opsi obfuscation rute via `ADMIN_PATH`, serta penegakan otorisasi berlapis (`src/proxy.ts` + `requireAdmin`). Mendukung antrean review di `/admin` & `/admin/review`, **AI Bulk Review** (`autoResolveDraft`), editor halaman statis (`SitePage`), kontrol henti sinkronisasi aktif (`DELETE /api/admin/sync`), riwayat sinkronisasi persisten di `/admin/activity` (`SyncLog`, 30 hari), live console server di `/admin/console` (ring buffer 500 baris), endpoint audit metrik `/api/admin/health`, dan `pg_try_advisory_lock` agar daemon/CLI tidak bertabrakan. |
| **AI Provider Chain UI** | Rantai provider ekstraksi diatur dari `/admin/settings` tanpa deploy: urutan, model, aktif/nonaktif, dan API key tersimpan terenkripsi AES-256-GCM (kunci dari `AI_CONFIG_SECRET`, fallback `ADMIN_SECRET`). Env (`GEMINI_*`, `GROQ_*`, `OPENROUTER_*`, `GEMMA_MODEL`) tetap menjadi fallback bila tabel kosong. Tuning ekstraksi (temperature, `maxTokens`, `promptChars`, timeout) tersimpan di `AiExtractionSetting`. |
| **Source Provenance & Integrity Audit** | Setiap field yang ditulis adapter tercatat di `CharacterSourceProvenance` (source, field, lisensi, confidence); sumber roster-only (AniList/Jikan/Kitsu/Bangumi) ditolak menulis field bab. Audit read-only `audit-lore-coverage.ts` + `diff-lore-snapshots.ts` membandingkan coverage antar-run, `backfill-temporal-ranges.ts` meng-clamp data legacy di luar total bab, dan `backfill-legacy-provenance.ts` menandai baris lama sebagai `legacy` alih-alih menebak sumber. |
| **Public Reports & Legal Pages** | Form `/contact` mengirim tiket (`spoiler`/`data`/`series`/`other`) ke tabel `Ticket` untuk direview di `/admin/tickets` (tanpa email). Halaman `/terms`, `/privacy`, `/dmca`, dan `/credits` tersedia untuk kebijakan layanan serta atribusi. |
| **Catalog & Lore Coverage Dashboard** | Halaman `/status` menampilkan tingkat kedalaman data per seri (Tier 1–3) dengan filter tier, pencarian, paginasi, dan status sinkronisasi *live*. |
| **Methodology & Attribution Docs** | Halaman `/methodology` dan `/about` (dapat diedit via CMS admin) serta footer global mendokumentasikan model Zero-Spoiler, pipeline Tier 1–3, dan atribusi wajib seluruh sumber data publik. Halaman `/dmca`, `/privacy`, dan `/terms` memakai editor `SitePage` yang sama. |
| **Hardening, SEO & Observability** | Header keamanan CSP, `X-Frame-Options: DENY`, `nosniff`, `robots.ts` (blokir crawling rute admin), `sitemap.ts` dinamis, metadata OpenGraph/Twitter per seri, batas error global (`error.tsx`), dan probe `/api/health`. |

---

## 🏗️ Arsitektur Sistem

### 1. Zero-Spoiler Two-Layer Security Model

```
Pengguna menggeser slider ke Bab N (atau membuka /media/[id]?chapter=N)
                 │
                 ▼
┌────────────────────────────────────────────────────────────────────────┐
│  Layer 1: Chapter Scoping (Database / Backend — Non-Negotiable)         │
│  ────────────────────────────────────────────────────────────────────  │
│  • Karakter tampil jika (debutKnown && introducedAtChapter <= N)       │
│    atau !debutKnown (ditampilkan terpisah sbg "Debut unknown")         │
│  • Temporal Deceased Visibility: Karakter wafat di bab D tetap tampil  │
│    pada bab D, lalu disembunyikan mulai bab D+1 (kecuali bangkit lagi) │
│  • WHERE validFrom <= N AND (validUntil > N OR validUntil IS NULL)     │
│  • Validasi dua sisi: Relasi dibuang jika source/target belum muncul   │
│  • Faction Membership mengikuti validitas kemunculan Faksi             │
│  • Field internal (validFrom, validUntil, introducedAtChapter)         │
│    TIDAK PERNAH dikirim ke client                                      │
└────────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼ (Hanya data aktif bab N yang lolos)
┌────────────────────────────────────────────────────────────────────────┐
│  Layer 2: Sensitivity UI Layer (Frontend — UX Control)                 │
│  ────────────────────────────────────────────────────────────────────  │
│  • isSensitive: true dirender tertutup: [Spoiler ▼]                    │
│  • Klik eksplisit untuk expand (▲)                                     │
│  • Edge sensitif dirender garis putus-putus; label disembunyikan       │
│    sampai node/edge dipilih oleh pembaca                               │
│  • State reveal OTOMATIS DI-RESET setiap slider chapter bergeser       │
└────────────────────────────────────────────────────────────────────────┘
```

### 2. Aturan Temporal Universal (Database Contract)

* `validFrom` = Bab pertama di mana fakta/relasi ini **mulai berlaku** (inklusif).
* `validUntil` = Bab pertama di mana fakta/relasi ini **sudah TIDAK berlaku** (eksklusif). Nilai `null` = berlaku seterusnya.
* *Contoh Kematian:* Bab 1–49 berstatus `Alive` (`validFrom: 1, validUntil: 50`), Bab 50+ berstatus `Deceased` (`validFrom: 50, validUntil: null`).
* **Constraint Integritas:** Baris dengan `validUntil <= validFrom` atau `validFrom < 1` ditolak secara otomatis oleh aplikasi (`validateTemporalBounds`).

---

## 📂 File Kunci & Fungsinya

Peta file yang paling menentukan perilaku Constella — mulai dari kontrak zero-spoiler di backend sampai pipeline ingestion.

### 🛡️ Inti Zero-Spoiler (Backend Contract)

| File | Fungsi |
|---|---|
| `prisma/schema.prisma` | Sumber kebenaran model temporal: `introducedAtChapter`, `validFrom`/`validUntil`, `lastAppearanceChapter`, `debutKnown`, relasi seri, `CharacterSourceProvenance`, `AiProviderConfig`/`AiExtractionSetting`, `Ticket`, `SyncLog`, `SitePage`. |
| `src/lib/temporal.ts` | Satu-satunya tempat aturan `validFrom`/`validUntil` divalidasi & difilter. |
| `src/lib/character-timeline.ts` | Guardrail bab: clamp ke `1..totalChapters` & tolak `lastAppearance` sebelum debut. |
| `src/app/api/media/**` | API publik katalog & graph (`?chapter=N`); membuang field internal sebelum respons dikirim. |
| `tests/graph.test.ts` | Integration test anti-kebocoran spoiler (butuh DB ter-seed). |

### 🕸️ Kanvas Graf (Frontend)

| File | Fungsi |
|---|---|
| `src/components/GraphCanvas.tsx` | Engine Cytoscape.js: render node/edge, warna kategori, reset reveal. |
| `src/lib/graph-layout.ts` | Layout *chapter-aware*: protagonis di pusat, karakter tanpa relasi dipisah ke grid. |
| `src/lib/edge-routing.ts` | `edgeBend`: garis lurus bila jalur bersih, melengkung hanya saat melewati node. |
| `src/components/ChapterSlider.tsx` | Slider pemilih bab; memicu filter ulang & reset state spoiler. |
| `src/components/FloatingPanel.tsx` | Panel detail karakter: semua tipe relasi aktif + `SpoilerToggle`. |

### 🛰️ Ingestion & Sumber Data

| File | Fungsi |
|---|---|
| `scripts/seed-popular.ts` | **Tier 1** — bulk katalog AniList tanpa AI. |
| `src/lib/live-chapters.ts` | Jumlah bab live: MangaUpdates → MangaDex (fallback outage) → Kitsu. |
| `src/lib/fandom.ts` | Scraper Fandom MediaWiki: unified search, infobox terender, cache subdomain persisten. |
| `src/lib/alt-sources.ts` | Adapter cadangan roster/potret: Wikipedia, Kitsu, Jikan, dan Bangumi (opt-in; tidak menulis field bab). |
| `src/lib/provenance.ts` | Pencatat `CharacterSourceProvenance` per field + guardrail `SOURCE_CHAPTER_CAPABLE`. |
| `scripts/enrich-fandom.ts` | **Tier 2** — ekstraksi kategori Fandom ke tabel review (tanpa LLM). |
| `scripts/enrich-all.ts` | **Tier 3** — batch lore enrichment komprehensif ke DB. |
| `src/lib/gemini.ts` | Ekstraksi LLM 4-tahap: Gemini → Groq → OpenRouter → Gemma. |
| `src/lib/name-resolution.ts`, `src/lib/name-dedupe.ts` | Map nama hasil LLM ke FK karakter; normalisasi alias & gabung duplikat. |
| `scripts/run-global-lore-sync.ts` | Orkestrator global: ingest cast → enrich-all. |

### ⚙️ Operasional & Sinkronisasi

| File | Fungsi |
|---|---|
| `scripts/run-background-daemon.ts` | Daemon sinkronisasi berkala (interval 6 jam). |
| `src/lib/background-sync.ts` | Engine sinkronisasi Tier 1 & 2 terjadwal (+ cancel). |
| `src/lib/sync-lock.ts` | `pg_try_advisory_lock` — cegah daemon/CLI saling bertabrakan. |
| `src/lib/console-capture.ts` + `src/app/admin/console/` | Ring buffer 500 baris log server untuk live console. |
| `scripts/sync-catalog-continuous.ts` | Crawler katalog AniList berkelanjutan (rate-limit safe). |

### 🔐 Admin, Auth & Keamanan

| File | Fungsi |
|---|---|
| `src/proxy.ts` | Proteksi rute admin + rewrite `ADMIN_PATH`. |
| `src/lib/admin-auth.ts` | Cookie sesi HMAC-SHA256 `httpOnly`, constant-time compare, `requireAdmin`. |
| `src/lib/admin-password.ts` | Hash & verifikasi password admin via Node `scrypt`. |
| `src/lib/rate-limit.ts` | Fixed-window limiter untuk percobaan login admin. |
| `src/lib/ai-config.ts` | Rantai provider AI dari DB: enkripsi AES-256-GCM, fallback env, sanitasi settings ekstraksi. |
| `src/app/admin/settings/` | UI pengaturan urutan provider, model, key, dan tuning ekstraksi. |
| `src/app/admin/tickets/` + `src/app/contact/` | Form laporan publik (`Ticket`) dan antrean review admin. |
| `next.config.ts` | Header keamanan (CSP, `X-Frame-Options`, `nosniff`) & rewrite `ADMIN_PATH`. |

### 🧾 Konfigurasi & Pengujian

| File | Fungsi |
|---|---|
| `.env.example` | Template env: `DATABASE_URL`, kunci AI provider, kredensial admin, `ADMIN_PATH`, interval sync & tuning ekstraksi. |
| `prisma.config.ts` | Konfigurasi Prisma 7 CLI & datasource. |
| `tests/` | 21 test assert-based: graph zero-leak, route contract, auth, provenance, provider chain, parser wiki, dll. |

---

## 🚀 Panduan Memulai (Getting Started)

### Kebutuhan Sistem (Prerequisites)
- **Node.js** ≥ 20.9.0 (syarat Next.js 16)
- **PostgreSQL** ≥ 15.x
- **npm** (atau pnpm / yarn)

### 1. Clone & Instalasi

```bash
git clone https://github.com/gleey/constella.git
cd constella
npm install
```

### 2. Konfigurasi Environment (`.env`)

Salin file `.env.example` menjadi `.env`:

```bash
cp .env.example .env
```

Sesuaikan nilai variabel di `.env`:

```env
# ==============================================================================
# Database Configuration (PostgreSQL + Prisma)
# ==============================================================================
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/spoiler_free_map?schema=public"

# ==============================================================================
# AI / LLM Configuration (Tahap 3 - Wikitext Ingestion)
# Fallback Chain: 1. Gemini Utama -> 2. Groq -> 3. OpenRouter -> 4. Gemini Gemma
# Urutan provider/model/key dapat diubah dari /admin/settings (key terenkripsi di DB).
# ==============================================================================
# Opsional: kunci enkripsi key yang disimpan di DB. Default = ADMIN_SECRET.
# AI_CONFIG_SECRET="another-long-random-secret"

GEMINI_API_KEY="your-gemini-api-key-here"
GEMINI_MODEL="gemini-3.5-flash, gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-3.1-flash-lite, gemini-3-flash-preview"

GROQ_API_KEY="your-groq-api-key-here"
GROQ_MODEL="openai/gpt-oss-120b"

OPENROUTER_API_KEY="your-openrouter-api-key-here"
OPENROUTER_MODEL="openrouter/free"

# Order 4 fallback via Gemini API (hanya aktif jika GROQ_API_KEY & OPENROUTER_API_KEY ikut terisi)
GEMMA_MODEL="gemini/gemma-4-31b-it, gemini/gemma-4-26b-a4b-it"

# ==============================================================================
# Security & Admin Authentication
# ==============================================================================
# Secret untuk menandatangani cookie sesi HMAC-SHA256 & header x-admin-token.
ADMIN_SECRET="constella-admin-secret"

# Login UI di /admin/login memakai username + hash scrypt (bukan password plaintext).
# Generate hash dengan:
#   npx tsx -e "import('./src/lib/admin-password.ts').then(m=>console.log(m.hashAdminPassword('PASSWORD_BARU')))"
ADMIN_USERNAME="admin"
ADMIN_PASSWORD_HASH=""

# Opsional: sembunyikan UI admin di /<ADMIN_PATH> (mis. "console-x7k29q") agar /admin membalas 404.
ADMIN_PATH=""

# ==============================================================================
# Background Daemon & Serverless Stability (opsional)
# ==============================================================================
# Set "true" pada server/VM/VPS untuk mengaktifkan daemon Tier 1 (tanpa AI).
# Kosongkan pada deploy serverless (Vercel) dan gunakan cron eksternal.
ENABLE_IN_APP_DAEMON="true"

# Opsional: aktifkan lore sync otomatis berkala (MEMAKAN TOKEN AI)
ENABLE_AUTO_LORE_SYNC=""
LORE_SYNC_INTERVAL_HOURS="168"
LORE_SYNC_BATCH="2"
LORE_SYNC_REVIEW="true"
LORE_SYNC_CONCURRENCY="2"

# Opsional: interval catalog sync Tier 1 dalam jam (default kode 6; 24 disarankan).
CATALOG_SYNC_INTERVAL_HOURS="24"

# Opsional: izinkan roster karakter Bangumi (opt-in, hanya nama/potret; tanpa field bab).
# BANGUMI_ROSTER="1"

# Opsional: base URL produksi untuk OpenGraph, sitemap.xml, dan robots.txt
NEXT_PUBLIC_SITE_URL="https://constella.app"
```

### 3. Setup Database & Migrasi

```bash
# Generate Prisma Client
npx prisma generate

# Terapkan seluruh migrasi skema database (13 migrasi)
npx prisma migrate deploy

# Opsional, lokal saja: dorong skema langsung tanpa migrasi saat eksperimen
# npx prisma db push

# Jalankan seed data uji coba (memuat kasus uji temporal)
npx prisma db seed
```

*(Untuk pengembangan skema baru di lokal, gunakan `npx prisma migrate dev`.)*

### 4. Menjalankan Aplikasi

```bash
npm run dev
```

Buka peramban di [http://localhost:3000](http://localhost:3000).

### 5. Otorisasi Admin

- Pada mode lokal (`NODE_ENV !== "production"`) saat `ADMIN_SECRET` belum di-set, endpoint dan halaman admin dapat diakses tanpa autentikasi untuk mempermudah pengembangan.
- Saat `ADMIN_SECRET` dan `ADMIN_PASSWORD_HASH` diisi (wajib untuk produksi), buka `/admin/login` (atau `/<ADMIN_PATH>/login` jika `ADMIN_PATH` aktif) lalu masuk menggunakan `ADMIN_USERNAME` dan password yang sesuai untuk mendapatkan cookie sesi `httpOnly` berdurasi 30 hari.
- Untuk skrip atau *curl*, kirim `x-admin-token: <ADMIN_SECRET>` atau `Authorization: Bearer <ADMIN_SECRET>`.

---

## 🛠️ CLI Skrip & Otomatisasi Data

Proyek ini menyediakan skrip npm dan CLI di folder `scripts/` untuk sinkronisasi katalog, perbaikan metadata, dan ekstraksi lore:

| Perintah | Deskripsi | Opsi Berguna |
|---|---|---|
| `npm run dev` | Menjalankan server Next.js lokal | `-` |
| `npm run build` | Build bundle production | `-` |
| `npm run start` | Menjalankan server production Next.js | `-` |
| `npm run lint` | Memeriksa kode dengan ESLint | `-` |
| `npm run sync:daemon` | Menjalankan background worker daemon (interval 6 jam) | `-` |
| `npm run sync:catalog` | Crawler katalog AniList berkelanjutan (tanpa AI) | `--maxPages=20`, `--ongoingOnly`, `--loop` |
| `npm run sync:ongoing` | Update metadata & jumlah bab seri yang masih *ongoing/releasing* | `-` |
| `npm run sync:repair` | Memperbaiki cover media & URL foto karakter live | `-` |
| `npm run sync:lore:global` | Lore sync global: ingest cast (no AI) → `enrich-all` (AI, memakan token) | `--limit=20` |
| `npx tsx -r dotenv/config scripts/seed-popular.ts` | **Tier 1:** Bulk ingest katalog judul populer dari AniList (tanpa AI) | `--pages=2`, `--perPage=20`, `--limit=40`, `--country=KR`, `--sort=POPULARITY_DESC`, `--media-only`, `--throttle=800`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/ingest-fandom-cast.ts` | Ingest roster karakter dari wiki Fandom / fallback langsung ke tabel `Character` | `--mediaId=<anilistId>`, `--limit=500`, `--empty-only`, `--sources=bangumi`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/enrich-fandom.ts` | **Tier 2:** Ekstraksi kategori Fandom ke antrean review `DraftIngestion` | `--mediaId=<uuid>`, `--title="Solo Leveling"`, `--all`, `--limit=50`, `--auto-approve`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/enrich-all.ts` | **Tier 3:** Batch lore enrichment komprehensif langsung ke DB | `--mediaId=<uuid>`, `--series=<slug>`, `--limit=20`, `--max-llm-calls=N`, `--max-llm-attempts=N`, `--resume`, `--only-missing-lore`, `--rewrite` |
| `npx tsx -r dotenv/config scripts/backfill-debut.ts` | Backfill `debutKnown`, `isProtagonist`, bab debut & `lastAppearanceChapter` dari infobox Fandom | `--max-media N`, `--per-media N`, `--media "<judul>"`, `--last-appearance` |
| `npx tsx -r dotenv/config scripts/backfill-relations.ts` | Backfill tautan `PREQUEL`/`SEQUEL` AniList untuk katalog yang ada | `--max-media N`, `--concurrency N` |
| `npx tsx -r dotenv/config scripts/backfill-live-chapters.ts` | Backfill jumlah bab live untuk seri *releasing* ber-placeholder 100 bab | `-` |
| `npx tsx -r dotenv/config scripts/backfill-live-statuses.ts` | Backfill status rilis media via AniList (authoritative by `anilistId`) | `-` |
| `npx tsx -r dotenv/config scripts/backfill-ratings-and-status.ts` | Backfill rating konten & status rilis seluruh media via AniList | `-` |
| `npx tsx -r dotenv/config scripts/audit-wiki-resolution.ts` | Audit resolusi wiki seluruh katalog (deteksi seri tanpa wiki/karakter) | `--min-chars=5` |
| `npx tsx -r dotenv/config scripts/fix-factions.ts` | Perbaikan relasi keanggotaan faksi karakter | `-` |
| `npx tsx -r dotenv/config scripts/remove-duplicates.ts` | Audit duplikat media lama & URL gambar rusak (default dry-run) | `--apply` |
| `npx tsx -r dotenv/config scripts/audit-lore-coverage.ts` | Audit read-only coverage katalog/karakter/wiki + provenance; menulis snapshot `graphify-out/lore-coverage.json` | `--since=<ISO/date>`, `--wait-lock` |
| `npx tsx scripts/diff-lore-snapshots.ts` | Diff dua snapshot audit: delta metrik global + media yang menang/kehilangan lore (per ID) | `<before.json> <after.json>` |
| `npx tsx -r dotenv/config scripts/backfill-temporal-ranges.ts` | Clamp data temporal legacy di luar `totalChapters` (debut, `lastAppearance`, `validFrom`, `validUntil`), idempoten | `--apply` |
| `npx tsx -r dotenv/config scripts/backfill-legacy-provenance.ts` | Tandai baris lore pra-provenance sebagai `legacy` (origin jujur, bukan tebakan `fandom`) | `--apply` |
| `npx tsx -r dotenv/config scripts/normalize-character-names.ts` | Higiene nama karakter: trim, spasi ganda, zero-width, placeholder `???` → `Unknown` | `--apply` |
| `npx tsx scripts/approve-draft-relationships.ts` | Serap relasi yang tertahan di draft lama ke graf aktif, lalu bersihkan `parsedJson` | `--apply` |

> Pastikan file `.env` sudah terkonfigurasi. Gunakan `-r dotenv/config` saat memanggil `npx tsx` langsung agar seluruh variabel environment termuat.

---

## 📡 Dokumentasi Endpoint API

### 🌐 Public API

| Method | Endpoint | Deskripsi |
|---|---|---|
| `GET` | `/api/media` | Katalog media dengan filter `q`, `type`, `status`, `rating`, `tier` (`TIER1`–`TIER3`), `featured=1`, serta paginasi `paginated=1&limit=24&offset=0&meta=1` |
| `GET` | `/api/media/[mediaId]` | Header metadata seri beserta daftar relasi `PREQUEL`/`SEQUEL` |
| `GET` | `/api/media/[mediaId]/graph?chapter=N` | Graf relasi bebas-spoiler untuk seri `mediaId` pada bab `N` |
| `GET` | `/api/pages/[slug]` | Konten halaman statis publik (`about`, `methodology`, `dmca`, `privacy`, `terms`) |
| `POST` | `/api/tickets` | Kirim laporan publik dari `/contact` (`type`: `spoiler`/`data`/`series`/`other`, `message` ≤4000 char, `seriesTitle?`, `chapter?`, `replyEmail?`); honeypot `website` diabaikan |
| `GET` | `/api/health` | Probe kesehatan layanan & koneksi PostgreSQL (`{ ok, db }`) |

#### Contoh Response Contract `GET /api/media/[mediaId]/graph?chapter=50`
```json
{
  "mediaId": "21b733f4-b322-4985-a847-c75caea6f028",
  "chapter": 50,
  "totalChapters": 200,
  "factions": [
    { "id": "uuid-fac-1", "name": "Baskerville Clan", "colorHex": "#dc2626" }
  ],
  "nodes": [
    {
      "id": "uuid-char-1",
      "name": "Vikir van Baskerville",
      "imageUrl": "https://...",
      "debutChapter": 1,
      "lastAppearanceChapter": null,
      "debutKnown": true,
      "isProtagonist": true,
      "status": { "status": "Alive", "isSensitive": false },
      "description": { "text": "Swordmaster of the Ironblood...", "isSensitive": true, "source": "fandom" },
      "factions": [ { "factionId": "uuid-fac-1", "isSensitive": false } ]
    }
  ],
  "edges": [
    {
      "id": "uuid-edge-1",
      "source": "uuid-char-1",
      "target": "uuid-char-2",
      "relationType": "Ally",
      "relationTypes": [
        { "type": "Ally", "source": "uuid-char-1", "target": "uuid-char-2", "isSensitive": false }
      ],
      "isSensitive": false
    }
  ],
  "protagonistId": "uuid-char-1"
}
```
> **Keamanan:** Field internal `validFrom`, `validUntil`, dan `introducedAtChapter` tidak pernah dimunculkan pada response publik. `relationTypes` menyimpan arah tiap baris relasi (`source`/`target`) agar label asimetris (mis. *Husband* vs *Wife*) tetap benar untuk endpoint yang dipilih.

---

### 🔐 Admin API (CMS)

| Method | Endpoint | Deskripsi |
|---|---|---|
| `POST` / `GET` / `DELETE` | `/api/admin/auth` | Login admin (`username`+`password` atau `token`), cek status sesi, dan logout |
| `GET` / `POST` / `DELETE` | `/api/admin/sync` | Status daemon, trigger sinkronisasi (`mode`: `"catalog"`, `"lore"`, atau `"instant"`), dan hentikan sync aktif (`DELETE`) |
| `GET` | `/api/admin/activity` | Riwayat log sinkronisasi persisten dari tabel `SyncLog` (query: `mode`, `limit`, `since`) |
| `GET` | `/api/admin/console` | Tail output console server secara live dari ring buffer (query: `since`, `level`, `limit`) |
| `GET` / `POST` | `/api/admin/health` | Audit metrik kelengkapan data katalog & karakter (`debutUnknown`, `lastAppearanceMissing`, `debutCoverage`, `pendingDrafts`); POST membersihkan `lastAppearanceChapter` yang lebih kecil dari bab debut |
| `GET` / `PUT` | `/api/admin/ai-settings` | Rantai provider AI (urutan, model, enabled, key terenkripsi; GET tidak pernah mengembalikan key plaintext) & tuning ekstraksi |
| `GET` | `/api/admin/tickets` | Daftar tiket laporan publik (filter `status` & `type`) |
| `PATCH` / `DELETE` | `/api/admin/tickets/[id]` | Ubah status tiket (`OPEN`/`IN_PROGRESS`/`DONE`) atau hapus tiket |
| `POST` | `/api/admin/catalog-import` | Impor massal atau update rilisan *ongoing* dari AniList |
| `GET` | `/api/admin/anilist/search?q=...` | Autocomplete pencarian seri di AniList |
| `POST` | `/api/admin/ingest` | Ingestion manual satu seri (AniList + Fandom + AI parsing) |
| `GET` / `PATCH` | `/api/admin/characters?mediaId=...` | Daftar karakter suatu media + koreksi manual (nama, alias, bab debut/`lastAppearance`, fase deskripsi/status) |
| `GET` | `/api/admin/drafts` | Daftar draft ingestion (filter opsional `mediaId`, `status`, `q`) |
| `GET` / `PATCH` | `/api/admin/drafts/[id]` | Detail draft & edit `parsedJson` (batas bab atau flag `isSensitive`) |
| `POST` | `/api/admin/drafts/[id]/resolve` | Menyelesaikan nama `UNRESOLVED` (`map`, `create`, atau `discard`) |
| `POST` | `/api/admin/drafts/[id]/approve` | Menyetujui draft ke tabel aktif (idempoten, menolak jika masih ada `UNRESOLVED`) |
| `POST` | `/api/admin/drafts/[id]/reject` | Menolak draft dari antrean review |
| `POST` | `/api/admin/drafts/bulk-review` | Proses massal draft (`approve` / `reject` / `skip`, dengan opsi `resolveUnresolved`) |
| `GET` / `POST` | `/api/admin/relationships` | Daftar relasi aktif per media atau tambah relasi temporal baru |
| `PATCH` / `DELETE` | `/api/admin/relationships/[id]` | Mengubah rentang bab (`validFrom`, `validUntil`) / sensitivitas atau menghapus relasi |
| `DELETE` | `/api/media/[mediaId]` | Menghapus seri beserta seluruh data karakter & relasinya |
| `PUT` | `/api/pages/[slug]` | Menyimpan perubahan konten halaman statis (`about`, `methodology`, `dmca`, `privacy`, `terms`) |

> **Otorisasi Admin:** Seluruh endpoint di atas (kecuali proses login pada `/api/admin/auth`) dilindungi oleh **`src/proxy.ts`** dan verifikasi tingkat handler (`requireAdmin`) yang memvalidasi `ADMIN_SECRET` melalui:
> - Header `x-admin-token: <secret>`
> - Header `Authorization: Bearer <secret>`
> - Cookie `admin_token` bertanda tangan HMAC-SHA256 (diperoleh via `/admin/login`)

---

## 🧪 Pengujian (Automated Testing)

Proyek ini menyediakan 21 test assert-based tanpa framework, masing-masing berdiri sendiri:

```bash
npx tsx tests/<nama>.test.ts
```

**Unit / kontrak (tanpa database):**
- `edge-routing`, `graph-layout`, `season-chapters`, `character-timeline` — routing garis, layout chapter-aware, penomoran season/volume, clamp bab & aturan *last appearance*.
- `relations`, `media-relations`, `wiki-relations`, `wiki-host` — kategori relasi, `PREQUEL`/`SEQUEL` + reuse debut, parser infobox deterministik, resolusi host MediaWiki.
- `security`, `audit-keys`, `name-resolution` — auth/proxy/SSRF, definisi metrik audit & dedupe, regresi resolver nama.
- `gemini-normalize`, `enrich-budget`, `lore-concurrency`, `bangumi-roster`, `purge-guard` — normalisasi output LLM, budget LLM global, paralelisme lore, adapter Bangumi, guard purge roster kosong.

**Contract / integration (perlu `.env` + PostgreSQL ter-seed):**
- `graph.test.ts` — iterasi bab $1 \le N \le \text{totalChapters}$ untuk memastikan tidak ada fakta `validFrom > N`, karakter `debutKnown` dengan `introducedAtChapter > N`, karakter wafat yang bocor melewati bab kematiannya (*deceased visibility*), dangling edge, maupun atribut terlarang (`validFrom`, `validUntil`, `introducedAtChapter`) yang bocor ke payload publik.
- `graph-route.test.ts` — memanggil handler `GET /api/media/[mediaId]/graph` asli: validasi `chapter` (desimal/0/negatif/out-of-range → 400), filter temporal, dan kontrak payload.
- `ai-config.test.ts`, `provider-chain.test.ts`, `provenance-paths.test.ts` — round-trip enkripsi key (tanpa plaintext), dispatch provider dari DB, guardrail provenance roster-only.

---

## 📄 Lisensi, Atribusi & Hak Cipta

Proyek Skripsi Sarjana — Dikembangkan oleh **Graciano Tilaar**.
Hak Cipta Dilindungi Undang-Undang.

### Atribusi Sumber Data (Wajib)

Constella menyandarkan data pada sumber publik berikut dan wajib mencantumkan kreditnya:

| Sumber | Kontribusi | Lisensi |
|---|---|---|
| **[AniList GraphQL API](https://anilist.co)** | Metadata judul, sampul resmi, genre, negara asal, relasi `PREQUEL`/`SEQUEL`, dan status rilis manga/manhwa | ToS AniList (non-commercial) |
| **[Fandom Community Wikis](https://fandom.com)** | Teks profil karakter, biografi, infobox relasi/debut, dan ringkasan alur cerita. Penemuan wiki melalui layanan pencarian resmi `services.fandom.com/unified-search` | [CC-BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| **[Wikipedia](https://en.wikipedia.org)** | Sumber cadangan karakter: artikel "List of ... characters" dan bagian karakter pada artikel seri, ketika wiki Fandom tidak memadai | [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| **[Kitsu API](https://kitsu.io)** | Sumber cadangan daftar karakter per media, nama alternatif, potret karakter, dan bio singkat; juga status rilis dan verifikasi identitas seri via mapping `anilist/manga` | Free public API — [Kitsu ToS](https://kitsu.io/terms); database komunitas tanpa lisensi data formal (backend Apache-2.0) |
| **[Jikan API (MyAnimeList)](https://jikan.moe)** | Sumber cadangan potret dan nama karakter ketika AniList, Fandom, dan Kitsu tidak menyediakannya | Free public REST API — [Jikan Docs](https://docs.api.jikan.moe/) |
| **[Bangumi](https://bangumi.tv)** | Roster/potret opt-in (`--sources=bangumi` atau `BANGUMI_ROSTER=1`); nama karakter aksara asli JP/CN sehingga **tidak pernah** menulis lore/field bab | API publik tidak resmi untuk scraping massal — perlakukan sebagai *gray*, hormati ≤1 rps |
| **[MangaUpdates API](https://api.mangaupdates.com)** | Jumlah bab terkini untuk seri yang masih *ongoing* (AniList melaporkan `chapters: null` untuk seri yang belum tamat) | Public API — [MangaUpdates ToS](https://www.mangaupdates.com/aboutus); database hasil kontribusi sukarelawan tanpa lisensi data formal |
| **[MangaDex API](https://api.mangadex.org/docs/)** | Cadangan jumlah bab & status rilis saat MangaUpdates *down* (bab tertinggi dari rilisan scanlation, verifikasi judul + tipe publikasi, penolakan doujin/spin-off) | Free public API — [MangaDex ToS](https://mangadex.org/compliance) |

**Urutan sumber karakter:** wiki Fandom (dedicated) → section hub Fandom → artikel karakter Wikipedia → bio Kitsu → potret cadangan Jikan → sintesis AI murni. Teks dari sumber mana pun melewati tahap ekstraksi AI yang sama, sehingga batas bab temporal tetap ditegakkan identik.

**Urutan jumlah bab:** AniList → MangaUpdates → MangaDex → Kitsu → nilai tersimpan → *floor* 100 (hanya bila semua sumber gagal). MangaDex otomatis mengambil alih saat circuit breaker MangaUpdates aktif (outage 502/504).

**Blocklist pipeline otomatis (lisensi NC/proprietary):** Namu Wiki (CC-BY-NC-SA), Baidu Baike, TV Tropes, Anime-Planet, MyDramaList, MangaUpdates (teks lore). Sumber-sumber ini tidak pernah masuk adapter/roster otomatis; hanya AniList/MangaUpdates/MangaDex untuk metadata bab sesuai tabel di atas.

**Provenance:** setiap field yang ditulis pipeline sumber dicatat di `CharacterSourceProvenance` (source, field, lisensi, confidence). Sumber roster-only (AniList/Jikan/Kitsu/Bangumi) tidak pernah menulis field bab — `debutKnown` tetap `false`. Audit coverage read-only: `npx tsx -r dotenv/config scripts/audit-lore-coverage.ts`.

**Jalur NO-GO (terbukti 2026-12-12, jangan dicoba ulang tanpa data baru):** halaman hub Fandom (vsbattles/koreanwebtoons/asurascans) — `Category:Characters` kosong dan section karakter interwiki hanya berisi 1 tokoh, roster yield 0/3 seri uji. Bangumi — pencarian judul Inggris tidak menemukan subjek yang cocok, yield 0/10 media 0-karakter; adapter tetap dorman dan `BANGUMI_ROSTER` tidak boleh diaktifkan global.

Atribusi lengkap dapat dilihat pada halaman `/about` dan footer global yang tampil di seluruh halaman.

### Atribusi Teknologi

Dibangun di atas stack berikut: **Next.js 16.4** (App Router), **React 19**, **TypeScript 5**, **Prisma 7.10** + **PostgreSQL 17**, **Tailwind CSS 4**, **Cytoscape.js 3.34**, **Google Gemini SDK** (`Gemini` & `Gemma`), **Groq API**, dan **OpenRouter API**.
