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
| `GET` / `PUT` | `/api/admin/monitor-settings` | Konfigurasi LLM Monitor batch (provider utama + 2 fallback) di `.env.monitor`; GET tidak pernah mengembalikan key plaintext |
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

Proyek ini menyediakan 28 file test assert-based tanpa framework, masing-masing berdiri sendiri:

```bash
npx tsx --test tests/*.test.ts
# atau satu file: npx tsx tests/<nama>.test.ts
```

**Unit / kontrak (tanpa database):**
- `edge-routing`, `graph-layout`, `season-chapters`, `character-timeline` — routing garis, layout chapter-aware, penomoran season/volume, clamp bab & aturan *last appearance*.
- `relations`, `media-relations`, `wiki-relations`, `wiki-host`, `character-wiki-title` — kategori relasi, `PREQUEL`/`SEQUEL` + reuse debut, parser infobox deterministik, resolusi host & judul halaman MediaWiki.
- `wiki-cache`, `clean-wikitext`, `fandom-transient` — TTL negative cache subdomain wiki, pemotongan wikitext panjang, retry kegagalan transient Fandom.
- `anilist-rate`, `catalog-schedule`, `monitor-config` — pacing & retry 429 AniList, penjadwalan catalog sync, parser konfigurasi LLM Monitor.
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
