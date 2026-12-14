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
| **Multi-Tier Ingestion Engine** | Pipeline bertingkat untuk mengisi database:<br>• **Tier 1:** Katalog AniList + resolusi bab *live* (MangaUpdates → MangaDex outage fallback → Kitsu) tanpa AI.<br>• **Tier 2:** Pencarian wiki Fandom (`unified-search` + cache subdomain persisten), paginasi kategori, parsing infobox deterministik — membaca HTML infobox terender (`action=parse`) lebih dulu untuk `First/Last Appearance` yang dihitung template wiki sebelum fallback ke parameter wikitext mentah (*no LLM* untuk relasi, debut & *last appearance*), serta fallback **Wikipedia**, **Kitsu**, dan **Jikan**. |
| **Resilient 4-Stage AI Fallback** | Ekstraksi lore terstruktur memakai rantai 4 penyedia otomatis:<br>1. **Google Gemini** (`gemini-3.5-flash`, `gemini-3.5-flash-lite`, dll.)<br>2. **Groq API** (`openai/gpt-oss-120b`, `llama-3.3-70b-versatile`)<br>3. **OpenRouter API** (`openrouter/free`)<br>4. **Gemini Gemma** (`gemini/gemma-4-31b-it`, `gemini/gemma-4-26b-a4b-it`)<br>Dilengkapi penjaga *description bleed* agar deskripsi antar-karakter tidak saling tertukar serta cakupan relasi lintas arc. |
| **Name Resolution & Deduplication** | Algoritma pencocokan nama otomatis (*case-insensitive*, *alias matching*, *romanization deduplication*) untuk memetakan nama hasil ekstraksi LLM ke tabel karakter, lengkap dengan antrean `UNRESOLVED` untuk verifikasi admin. |
| **Admin Auth, CMS & Monitoring** | Autentikasi **username + password** (`scrypt` hash) di `/admin/login` dengan cookie sesi bertanda tangan HMAC-SHA256 `httpOnly` (30 hari), pembatasan percobaan login per IP, opsi obfuscation rute via `ADMIN_PATH`, serta penegakan otorisasi berlapis (`src/proxy.ts` + `requireAdmin`). Mendukung antrean review di `/admin` & `/admin/review`, **AI Bulk Review** (`autoResolveDraft`), editor halaman statis (`SitePage`), kontrol henti sinkronisasi aktif (`DELETE /api/admin/sync`), riwayat sinkronisasi persisten di `/admin/activity` (`SyncLog`, 30 hari), live console server di `/admin/console` (ring buffer 500 baris), endpoint audit metrik `/api/admin/health`, dan `pg_try_advisory_lock` agar daemon/CLI tidak bertabrakan. |
| **Catalog & Lore Coverage Dashboard** | Halaman `/status` menampilkan tingkat kedalaman data per seri (Tier 1–3) dengan filter tier, pencarian, paginasi, dan status sinkronisasi *live*. |
| **Methodology & Attribution Docs** | Halaman `/methodology` dan `/about` (dapat diedit via CMS admin) serta footer global mendokumentasikan model Zero-Spoiler, pipeline Tier 1–3, dan atribusi wajib seluruh sumber data publik. |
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

## 📁 Struktur Direktori

```
constella/
├── prisma/
│   ├── migrations/                    # PostgreSQL schema migrations (5 migrasi)
│   ├── schema.prisma                  # Data model temporal (incl. lastAppearanceChapter), relasi seri, SyncLog & SitePage
│   └── seed.ts                        # Seeding awal dengan kasus uji lengkap
├── docs/
│   └── lore-cleanup.md                # Catatan kerja pembersihan lore (lokal, tidak di-commit)
├── public/
│   └── bg.jpg                         # Aset latar visual halaman utama
├── scripts/
│   ├── audit-wiki-resolution.ts       # Audit resolusi wiki seluruh katalog (--min-chars=N)
│   ├── backfill-debut.ts              # Backfill debutKnown, protagonist, debut & lastAppearance Fandom
│   ├── backfill-live-chapters.ts      # Backfill jumlah bab live untuk seri releasing
│   ├── backfill-live-statuses.ts      # Backfill status rilis media via AniList
│   ├── backfill-ratings-and-status.ts # Backfill rating konten & status rilis via AniList
│   ├── backfill-relations.ts          # Backfill tautan PREQUEL/SEQUEL dari AniList
│   ├── enrich-all.ts                  # Tier 3: Batch lore enrichment komprehensif ke DB
│   ├── enrich-fandom.ts               # Tier 2: Ekstraksi kategori Fandom ke tabel review
│   ├── fix-factions.ts                # Perbaikan keanggotaan faksi karakter
│   ├── ingest-fandom-cast.ts          # Ingest roster karakter dari Fandom/fallback ke DB
│   ├── remove-duplicates.ts           # Audit & pembersihan duplikat media serta gambar rusak
│   ├── run-background-daemon.ts       # Daemon sinkronisasi berkala (interval 6 jam)
│   ├── run-global-lore-sync.ts        # Orkestrator lore sync global (ingest cast → enrich-all)
│   ├── seed-popular.ts                # Tier 1: Bulk catalog seeder AniList (tanpa AI)
│   ├── series-config.ts               # Resolusi wiki & hint prioritas seri berbasis DB
│   ├── sync-all-live-images.ts        # Perbaikan & sinkronisasi aset foto karakter live
│   └── sync-catalog-continuous.ts     # Crawler katalog AniList berkelanjutan (rate-limit safe)
├── src/
│   ├── app/
│   │   ├── about/page.tsx             # Halaman About & atribusi sumber data wajib
│   │   ├── admin/
│   │   │   ├── activity/page.tsx      # Riwayat sinkronisasi persisten (SyncLog, retensi 30 hari)
│   │   │   ├── console/page.tsx       # Live tail server console (ring buffer in-memory)
│   │   │   ├── ingest/page.tsx        # Halaman trigger ingestion manual per seri
│   │   │   ├── login/page.tsx         # Halaman login admin (username + password)
│   │   │   ├── review/page.tsx        # Halaman validasi draft karakter & unresolved names
│   │   │   └── page.tsx               # Dashboard CMS admin, sync daemon (+ stop), bulk review & pages
│   │   ├── api/
│   │   │   ├── admin/
│   │   │   │   ├── activity/          # Riwayat persistent SyncLog (GET)
│   │   │   │   ├── anilist/search/    # Autocomplete pencarian media AniList
│   │   │   │   ├── auth/              # Login, cek sesi, dan logout cookie admin
│   │   │   │   ├── catalog-import/    # Impor massal metadata katalog AniList
│   │   │   │   ├── characters/        # Daftar karakter per media untuk resolusi draft
│   │   │   │   ├── console/           # Tail buffer live server console (GET)
│   │   │   │   ├── drafts/            # CRUD draft, resolve, approve, reject & bulk-review
│   │   │   │   ├── health/            # Audit metrik kelengkapan data katalog & karakter (GET)
│   │   │   │   ├── ingest/            # Ingestion satu seri (AniList + Fandom + AI)
│   │   │   │   ├── relationships/     # CRUD relasi aktif & batas bab temporal
│   │   │   │   └── sync/              # Status daemon, trigger sync & stop sync aktif (DELETE)
│   │   │   ├── health/route.ts        # Probe liveness & kesiapan koneksi PostgreSQL
│   │   │   ├── media/                 # Katalog publik, detail media & graph API (?chapter=N)
│   │   │   └── pages/[slug]/route.ts  # Baca & simpan konten halaman statis (about/methodology)
│   │   ├── media/[id]/
│   │   │   ├── layout.tsx             # Metadata SEO & OpenGraph dinamis per seri
│   │   │   └── page.tsx               # Halaman interaktif Reader Graph Visualization
│   │   ├── methodology/page.tsx       # Dokumentasi arsitektur & metodologi zero-spoiler
│   │   ├── status/page.tsx            # Halaman Catalog & Lore Coverage Dashboard (Tier 1–3)
│   │   ├── error.tsx                  # Global error boundary UI
│   │   ├── globals.css                # Desain tema gelap modern (Tailwind v4)
│   │   ├── layout.tsx                 # Root layout, font Geist & metadataBase
│   │   ├── not-found.tsx              # Halaman 404 kustom
│   │   ├── page.tsx                   # Katalog media, filter, pencarian & carousel beranda
│   │   ├── robots.ts                  # Kebijakan crawler & disallow jalur admin
│   │   └── sitemap.ts                 # Sitemap XML dinamis dari katalog DB
│   ├── components/
│   │   ├── AdminDrawer.tsx            # Drawer manajemen cepat (ingest, review, live edit)
│   │   ├── ChapterSlider.tsx          # Kontrol pemilihan bab
│   │   ├── CharacterModal.tsx         # Modal detail profil, status & timeline karakter
│   │   ├── CharacterSearch.tsx        # Pencarian instan karakter pada kanvas (/ atau Cmd+K)
│   │   ├── FloatingPanel.tsx          # Panel detail karakter, semua tipe relasi & spoiler toggle
│   │   ├── Footer.tsx                 # Footer global dengan atribusi, lisensi & navigasi
│   │   ├── GraphCanvas.tsx            # Engine Cytoscape.js (layout, routing, warna kategori)
│   │   ├── Navbar.tsx                 # Bar navigasi utama
│   │   ├── SpoilerToggle.tsx          # Komponen reveal/collapse spoiler
│   │   └── StatusClient.tsx           # Komponen interaktif halaman /status (filter & search)
│   ├── generated/prisma/              # Prisma client hasil generate otomatis (gitignored)
│   ├── instrumentation.ts             # Hook startup server: aktifkan console capture & daemon in-app (ENABLE_IN_APP_DAEMON=true)
│   ├── proxy.ts                       # Proteksi rute admin, signed cookie & ADMIN_PATH rewrite
│   └── lib/
│       ├── admin-auth.ts              # Utilitas HMAC cookie, constant-time compare & requireAdmin
│       ├── admin-password.ts          # Hashing & verifikasi password admin dengan Node scrypt
│       ├── alt-sources.ts             # Sumber karakter cadangan (Wikipedia, Kitsu, Jikan/MAL)
│       ├── anilist.ts                 # GraphQL client AniList (judul, cover, karakter, relasi)
│       ├── api-cache.ts               # Cache respons API eksternal (TTL in-memory)
│       ├── auto-sync.ts               # Orkestrasi sinkronisasi cepat per-katalog
│       ├── background-sync.ts         # Engine sinkronisasi berkala Tier 1 & Tier 2 (+ cancel)
│       ├── catalog-import.ts          # Impor katalog massal + update rilisan ongoing
│       ├── chapter-count.ts           # Resolusi jumlah bab (AniList → live → DB → fallback)
│       ├── console-capture.ts         # Ring buffer in-memory 500 baris output console server
│       ├── draft-bulk.ts              # Auto-resolusi nama pada mode AI bulk review
│       ├── edge-routing.ts            # Perhitungan kelengkungan edge menghindari node lain
│       ├── fandom.ts                  # Scraper Fandom MediaWiki (unified search, infobox, cache)
│       ├── gemini.ts                  # Extractor LLM 4-tahap (Gemini → Groq → OpenRouter → Gemma)
│       ├── graph-layout.ts            # Tata letak chapter-aware Cytoscape (connected vs isolated)
│       ├── kitsu-chapters.ts          # Lookup Kitsu (status rilis & mapping anilist/manga)
│       ├── live-chapters.ts           # Resolusi bab live (MangaUpdates + breaker → MangaDex → Kitsu)
│       ├── mangadex.ts                # Fallback jumlah bab & status rilis via MangaDex API
│       ├── media-relations.ts         # Normalisasi tautan PREQUEL/SEQUEL & reuse debut lintas seri
│       ├── name-dedupe.ts             # Normalisasi nama & heuristik penggabungan duplikat
│       ├── name-resolution.ts         # Resolusi target nama LLM ke Foreign Key database
│       ├── prisma.ts                  # Prisma client singleton
│       ├── rate-limit.ts              # Fixed-window rate limiter in-memory untuk login admin
│       ├── relations.ts               # Kategorisasi warna tipe relasi (family/friend/enemy/other)
│       ├── site-page.ts               # Konten bawaan & helper CMS halaman statis
│       ├── sync-lock.ts               # PostgreSQL advisory lock untuk mencegah tabrakan sync
│       ├── temporal.ts                # Validasi & filter temporal validFrom/validUntil
│       └── types.ts                   # Shared TypeScript types (GraphResponse contract)
├── tests/
│   ├── edge-routing.test.ts           # Unit test routing garis relasi menghindari node
│   ├── graph-layout.test.ts           # Unit test tata letak graf & ekstraksi debut/infobox
│   ├── graph.test.ts                  # Integration test zero-spoiler leakage (butuh DB seeded)
│   ├── media-relations.test.ts        # Unit test relasi prequel/sequel & reuse debut
│   ├── relations.test.ts              # Unit test kategorisasi & warna tipe relasi
│   ├── security.test.ts               # Unit test auth admin, scrypt, SSRF wiki & proxy
│   └── wiki-relations.test.ts         # Unit test parser relasi infobox deterministik Fandom
├── .env.example                       # Template konfigurasi environment
├── eslint.config.mjs                  # Konfigurasi ESLint Next.js
├── next.config.ts                     # Security headers (CSP), ADMIN_PATH rewrites & config Next
├── package.json                       # Dependensi & skrip eksekusi
├── postcss.config.mjs                 # Konfigurasi PostCSS untuk Tailwind CSS v4
├── prisma.config.ts                   # Konfigurasi Prisma 7 CLI & datasource
└── tsconfig.json                      # Konfigurasi TypeScript
```

---

## 🚀 Panduan Memulai (Getting Started)

### Kebutuhan Sistem (Prerequisites)
- **Node.js** ≥ 20.x
- **PostgreSQL** ≥ 15.x
- **npm** (atau pnpm / yarn)

### 1. Clone & Instalasi

```bash
git clone <repository-url>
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
# ==============================================================================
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

# Opsional: base URL produksi untuk OpenGraph, sitemap.xml, dan robots.txt
NEXT_PUBLIC_SITE_URL="https://constella.app"
```

### 3. Setup Database & Migrasi

```bash
# Generate Prisma Client
npx prisma generate

# Terapkan seluruh migrasi skema database
npx prisma migrate deploy

# Sinkronkan tambahan skema terbaru (mis. lastAppearanceChapter & SyncLog) bila belum dibuat migrasi baru
npx prisma db push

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
| `npm run build` | Build bundle production (juga menjalankan `postinstall: prisma generate`) | `-` |
| `npm run start` | Menjalankan server production Next.js | `-` |
| `npm run lint` | Memeriksa kode dengan ESLint | `-` |
| `npm run sync:daemon` | Menjalankan background worker daemon (interval 6 jam) | `-` |
| `npm run sync:catalog` | Crawler katalog AniList berkelanjutan (tanpa AI) | `--maxPages=20`, `--ongoingOnly`, `--loop` |
| `npm run sync:ongoing` | Update metadata & jumlah bab seri yang masih *ongoing/releasing* | `-` |
| `npm run sync:repair` | Memperbaiki cover media & URL foto karakter live | `-` |
| `npm run sync:lore:global` | Lore sync global: ingest cast (no AI) → `enrich-all` (AI, memakan token) | `--limit=20` |
| `npx tsx -r dotenv/config scripts/seed-popular.ts` | **Tier 1:** Bulk ingest katalog judul populer dari AniList (tanpa AI) | `--pages=2`, `--perPage=20`, `--limit=40`, `--country=KR`, `--sort=POPULARITY_DESC`, `--media-only`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/ingest-fandom-cast.ts` | Ingest roster karakter dari wiki Fandom / fallback langsung ke tabel `Character` | `--mediaId=<anilistId>`, `--limit=500`, `--empty-only`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/enrich-fandom.ts` | **Tier 2:** Ekstraksi kategori Fandom ke antrean review `DraftIngestion` | `--mediaId=<uuid>`, `--title="Solo Leveling"`, `--all`, `--limit=50`, `--auto-approve`, `--dry-run` |
| `npx tsx -r dotenv/config scripts/enrich-all.ts` | **Tier 3:** Batch lore enrichment komprehensif langsung ke DB | `--mediaId=<uuid>`, `--series=<slug>`, `--limit=20` |
| `npx tsx -r dotenv/config scripts/backfill-debut.ts` | Backfill `debutKnown`, `isProtagonist`, bab debut & `lastAppearanceChapter` dari infobox Fandom | `--max-media N`, `--per-media N`, `--media "<judul>"`, `--last-appearance` |
| `npx tsx -r dotenv/config scripts/backfill-relations.ts` | Backfill tautan `PREQUEL`/`SEQUEL` AniList untuk katalog yang ada | `--max-media N`, `--concurrency N` |
| `npx tsx -r dotenv/config scripts/backfill-live-chapters.ts` | Backfill jumlah bab live untuk seri *releasing* ber-placeholder 100 bab | `-` |
| `npx tsx -r dotenv/config scripts/backfill-live-statuses.ts` | Backfill status rilis media via AniList (authoritative by `anilistId`) | `-` |
| `npx tsx -r dotenv/config scripts/backfill-ratings-and-status.ts` | Backfill rating konten & status rilis seluruh media via AniList | `-` |
| `npx tsx -r dotenv/config scripts/audit-wiki-resolution.ts` | Audit resolusi wiki seluruh katalog (deteksi seri tanpa wiki/karakter) | `--min-chars=5` |
| `npx tsx -r dotenv/config scripts/fix-factions.ts` | Perbaikan relasi keanggotaan faksi karakter | `-` |
| `npx tsx -r dotenv/config scripts/remove-duplicates.ts` | Audit duplikat media lama & URL gambar rusak (default dry-run) | `--apply` |

> Pastikan file `.env` sudah terkonfigurasi. Gunakan `-r dotenv/config` saat memanggil `npx tsx` langsung agar seluruh variabel environment termuat.

---

## 📡 Dokumentasi Endpoint API

### 🌐 Public API

| Method | Endpoint | Deskripsi |
|---|---|---|
| `GET` | `/api/media` | Katalog media dengan filter `q`, `type`, `status`, `rating`, `tier` (`TIER1`–`TIER3`), `featured=1`, serta paginasi `paginated=1&limit=24&offset=0&meta=1` |
| `GET` | `/api/media/[mediaId]` | Header metadata seri beserta daftar relasi `PREQUEL`/`SEQUEL` |
| `GET` | `/api/media/[mediaId]/graph?chapter=N` | Graf relasi bebas-spoiler untuk seri `mediaId` pada bab `N` |
| `GET` | `/api/pages/[slug]` | Konten halaman statis publik (`about` atau `methodology`) |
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
      "description": { "text": "Swordmaster of the Ironblood...", "isSensitive": true },
      "factions": [ { "factionId": "uuid-fac-1", "isSensitive": false } ]
    }
  ],
  "edges": [
    {
      "id": "uuid-edge-1",
      "source": "uuid-char-1",
      "target": "uuid-char-2",
      "relationType": "Ally",
      "relationTypes": ["Ally"],
      "isSensitive": false
    }
  ],
  "protagonistId": "uuid-char-1"
}
```
> **Keamanan:** Field internal `validFrom`, `validUntil`, dan `introducedAtChapter` tidak pernah dimunculkan pada response publik.

---

### 🔐 Admin API (CMS)

| Method | Endpoint | Deskripsi |
|---|---|---|
| `POST` / `GET` / `DELETE` | `/api/admin/auth` | Login admin (`username`+`password` atau `token`), cek status sesi, dan logout |
| `GET` / `POST` / `DELETE` | `/api/admin/sync` | Status daemon, trigger sinkronisasi (`mode`: `"catalog"`, `"lore"`, atau `"instant"`), dan hentikan sync aktif (`DELETE`) |
| `GET` | `/api/admin/activity` | Riwayat log sinkronisasi persisten dari tabel `SyncLog` (query: `mode`, `limit`, `since`) |
| `GET` | `/api/admin/console` | Tail output console server secara live dari ring buffer (query: `since`, `level`, `limit`) |
| `GET` | `/api/admin/health` | Audit metrik kelengkapan data katalog & karakter (`debutUnknown`, `lastAppearanceMissing`, `debutCoverage`, `pendingDrafts`) |
| `POST` | `/api/admin/catalog-import` | Impor massal atau update rilisan *ongoing* dari AniList |
| `GET` | `/api/admin/anilist/search?q=...` | Autocomplete pencarian seri di AniList |
| `POST` | `/api/admin/ingest` | Ingestion manual satu seri (AniList + Fandom + AI parsing) |
| `GET` | `/api/admin/characters?mediaId=...` | Daftar karakter suatu media untuk dropdown resolusi nama |
| `GET` | `/api/admin/drafts` | Daftar draft ingestion (filter opsional `mediaId`, `status`, `q`) |
| `GET` / `PATCH` | `/api/admin/drafts/[id]` | Detail draft & edit `parsedJson` (batas bab atau flag `isSensitive`) |
| `POST` | `/api/admin/drafts/[id]/resolve` | Menyelesaikan nama `UNRESOLVED` (`map`, `create`, atau `discard`) |
| `POST` | `/api/admin/drafts/[id]/approve` | Menyetujui draft ke tabel aktif (idempoten, menolak jika masih ada `UNRESOLVED`) |
| `POST` | `/api/admin/drafts/[id]/reject` | Menolak draft dari antrean review |
| `POST` | `/api/admin/drafts/bulk-review` | Proses massal draft (`approve` / `reject` / `skip`, dengan opsi `resolveUnresolved`) |
| `GET` / `POST` | `/api/admin/relationships` | Daftar relasi aktif per media atau tambah relasi temporal baru |
| `PATCH` / `DELETE` | `/api/admin/relationships/[id]` | Mengubah rentang bab (`validFrom`, `validUntil`) / sensitivitas atau menghapus relasi |
| `DELETE` | `/api/media/[mediaId]` | Menghapus seri beserta seluruh data karakter & relasinya |
| `PUT` | `/api/pages/[slug]` | Menyimpan perubahan konten halaman `/about` atau `/methodology` |

> **Otorisasi Admin:** Seluruh endpoint di atas (kecuali proses login pada `/api/admin/auth`) dilindungi oleh **`src/proxy.ts`** dan verifikasi tingkat handler (`requireAdmin`) yang memvalidasi `ADMIN_SECRET` melalui:
> - Header `x-admin-token: <secret>`
> - Header `Authorization: Bearer <secret>`
> - Cookie `admin_token` bertanda tangan HMAC-SHA256 (diperoleh via `/admin/login`)

---

## 🧪 Pengujian (Automated Testing)

Proyek ini menyediakan unit test tanpa ketergantungan database serta integration test kepatuhan *zero-leakage*:

```bash
# Unit tests (tanpa database)
npx tsx tests/edge-routing.test.ts
npx tsx tests/graph-layout.test.ts
npx tsx tests/media-relations.test.ts
npx tsx tests/relations.test.ts
npx tsx tests/security.test.ts
npx tsx tests/wiki-relations.test.ts

# Integration test zero-spoiler leakage (memerlukan PostgreSQL & data seed)
npx tsx tests/graph.test.ts
```

**Cakupan Verifikasi:**
1. **Zero-Leakage Assurance (`graph.test.ts`):** Iterasi bab $1 \le N \le \text{totalChapters}$ untuk memastikan tidak ada fakta `validFrom > N`, karakter `debutKnown` dengan `introducedAtChapter > N`, karakter wafat yang bocor melewati bab kematiannya (*deceased visibility*), dangling edge, maupun atribut terlarang (`validFrom`, `validUntil`, `introducedAtChapter`) yang bocor ke payload publik.
2. **Keamanan Auth & Proxy (`security.test.ts`):** Verifikasi hashing `scrypt`, cookie HMAC-SHA256, constant-time compare, proteksi SSRF target wiki (`isValidWikiTarget`), serta matching `ADMIN_PATH` di `src/proxy.ts`.
3. **Graf, Routing & Relasi (`edge-routing`, `graph-layout`, `media-relations`, `relations`, `wiki-relations`):** Verifikasi tata letak node terhubung vs terisolasi, kelengkungan garis menghindari node, parsing infobox deterministik, dan reuse debut antar-sekuel/prekuel.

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
