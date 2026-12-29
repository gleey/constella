# Constella — Spoiler-Free Dynamic Character & Story Map

> Platform web interaktif berbasis *temporal graph* yang menyajikan peta relasi karakter manga/manhwa secara dinamis sesuai chapter terakhir yang dibaca pengguna — dengan jaminan **zero-spoiler** tanpa risiko kebocoran alur cerita.

![Next.js](https://img.shields.io/badge/Next.js-16.4-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7.10-2D3748?logo=prisma)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Cytoscape.js](https://img.shields.io/badge/Cytoscape.js-3.34-FF6B6B?logo=javascript)

---

## Tentang Constella

Membaca serial manga/manhwa berdurasi panjang (seperti *Tower of God*, *Omniscient Reader's Viewpoint*, *Solo Leveling*, atau *The Beginning After the End*) sering kali menyulitkan karena banyaknya karakter, perubahan aliansi, dan dinamika status tokoh. Membuka wiki publik berisiko langsung membocorkan informasi dari chapter mendatang.

**Constella** (*Constellation of Characters*) memodelkan hubungan antar-karakter sebagai graf temporal:

- **Dinamis per chapter** — hubungan, afiliasi, faksi, dan status kehidupan karakter hanya ditampilkan sesuai posisi *chapter slider* atau parameter `?chapter=N`.
- **Zero-spoiler by design** — informasi temporal di masa depan tidak pernah dikirim ke browser pengguna.
- **Pipeline data terotomatisasi** — katalog dari **AniList GraphQL** dan sumber pendukung (**MangaUpdates**, **MangaDex**, **Kitsu**); ekstraksi karakter dari **Fandom MediaWiki** dengan cadangan **Wikipedia**, **Kitsu**, **mirror MAL (Tenrai, jikan-edge)**, serta **MAL** dan **Shikimori** (opt-in untuk roster/potret); serta pemrosesan terstruktur melalui rantai penyedia AI yang dapat dikonfigurasi dari panel admin dengan fallback otomatis.

---

## Fitur Utama

| Fitur | Deskripsi |
|---|---|
| **Zero-Spoiler Temporal Graph** | Node (karakter), edge (relasi), status, dan faksi disaring di level database PostgreSQL. Karakter dengan debut terverifikasi (`debutKnown: true`) dibatasi `introducedAtChapter <= N`; data dengan `validFrom > N` tidak pernah dikirim ke client; karakter tanpa debut terverifikasi (`debutKnown: false`) ditandai garis putus-putus abu-abu (*Debut unknown*) tanpa fabrikasi chapter. Menerapkan **Temporal Deceased Visibility** (karakter yang wafat pada chapter `D` tetap tampil pada chapter `D`, lalu disembunyikan mulai chapter `D+1` kecuali terdapat status lanjutan/kebangkitan) serta badge *Last Appeared*. |
| **Two-Layer Protection System** | **Layer 1:** Filter keamanan chapter di backend (non-negotiable).<br>**Layer 2:** UI `isSensitive` `SpoilerToggle` — konten penting/twist disembunyikan di balik tombol reveal dan otomatis direset ketika slider chapter digeser. |
| **Intelligent Graph Canvas** | Visualisasi graf relasi interaktif berbasis **Cytoscape.js**:<br>• **Chapter-Aware Layout (`layoutChapterGraph`)** — jaringan karakter terhubung disusun dengan layout `cose` berpusat pada protagonis (`isProtagonist` ditandai halo emas di titik asal), sedangkan karakter tanpa relasi aktif dipisahkan ke grid ringkas (*No relations at this chapter*).<br>• **Satu garis per pasangan & kategori warna** — pasangan karakter digabung menjadi satu garis dengan prioritas tipe relasi spesifik (seluruh tipe aktif ditampilkan di panel detail), diwarnai berdasarkan kategori (`Family`, `Friend / Ally`, `Enemy / Rival`, `Other`).<br>• **Quiet Edges at Rest** — garis relasi dirender tipis saat diam (`opacity: 0.08`, sensitif `0.10`) agar graf padat tetap bersih, lalu menyala penuh (`opacity: 1`) beserta labelnya saat node/edge dipilih.<br>• **Smart Edge Routing (`edgeBend`)** — garis relasi lurus bila jalur bersih dan melengkung (`unbundled-bezier`) hanya saat melewati node lain, termasuk *reroute* otomatis ketika node digeser.<br>• **Responsif, carousel & deep link** — mendukung `?chapter=N`, tautan antar-seri `PREQUEL`/`SEQUEL` beserta reuse debut lintas seri, pintasan pencarian `/` atau `Ctrl/Cmd+K`, *bottom-sheet* mobile, serta carousel *Featured Today* tanpa ujung (*infinite seamless loop*) di beranda. |
| **Multi-Tier Ingestion Engine** | Pipeline bertingkat untuk mengisi database:<br>• **Tier 1** — katalog AniList + resolusi jumlah chapter *live* (MangaUpdates → MangaDex sebagai fallback saat outage → Kitsu) tanpa AI.<br>• **Tier 2** — pencarian wiki Fandom (`unified-search` + cache subdomain persisten), paginasi kategori, dan parsing infobox deterministik. Membaca HTML infobox terender (`action=parse`) terlebih dahulu untuk `First/Last Appearance` yang dihitung template wiki sebelum fallback ke parameter wikitext mentah (*no LLM* untuk relasi, debut, dan *last appearance*), serta fallback **Wikipedia**, **Kitsu**, **mirror MAL JSON (Tenrai → jikan-edge)**, dan **MAL** (opt-in).<br>• **Tier 3** — ekstraksi lore terstruktur (deskripsi, status, faksi, relasi) melalui rantai penyedia AI ke `DraftIngestion` (review) atau langsung ke DB, dengan provenance per field. |
| **Configurable AI Provider Fallback** | Ekstraksi lore terstruktur memakai rantai penyedia AI yang dapat dikonfigurasi sepenuhnya dari `/admin/settings`: urutan provider, model, status aktif, dan API key. Mendukung provider berbasis Gemini SDK serta endpoint OpenAI-compatible, dengan fallback otomatis antar-model/provider saat terjadi error, timeout, atau kuota habis. Dilengkapi penjaga *description bleed* agar deskripsi antar-karakter tidak saling tertukar serta cakupan relasi lintas arc. |
| **Name Resolution & Deduplication** | Algoritma pencocokan nama otomatis (*case-insensitive*, *alias matching*, *romanization deduplication*) untuk memetakan nama hasil ekstraksi LLM ke tabel karakter, lengkap dengan antrean `UNRESOLVED` untuk verifikasi admin. |
| **Admin Auth, CMS & Monitoring** | Autentikasi **username + password** (`scrypt` hash) di `/admin/login` dengan cookie sesi bertanda tangan HMAC-SHA256 `httpOnly` (30 hari), pembatasan percobaan login per IP, opsi obfuscation rute via `ADMIN_PATH`, serta penegakan otorisasi berlapis (`src/proxy.ts` + `requireAdmin`). Mendukung antrean review di `/admin` dan `/admin/review`, **AI Bulk Review** (`autoResolveDraft`), editor halaman statis (`SitePage`), kontrol henti sinkronisasi aktif (`DELETE /api/admin/sync`), riwayat sinkronisasi persisten di `/admin/activity` (`SyncLog`, 30 hari), live console server di `/admin/console` (ring buffer 500 baris), endpoint audit metrik `/api/admin/health`, dan `pg_try_advisory_lock` agar daemon/CLI tidak saling bertabrakan. |
| **AI Provider Configuration UI** | Rantai penyedia AI ekstraksi diatur dari `/admin/settings` tanpa deploy: tambah/hapus provider, atur urutan, model, status aktif, dan API key. API key disimpan terenkripsi AES-256-GCM (kunci dari `AI_CONFIG_SECRET`, fallback `ADMIN_SECRET`; GET tidak pernah mengembalikan key plaintext). Variabel environment penyedia tetap menjadi fallback awal bila konfigurasi database kosong. Tuning ekstraksi (`temperature`, `maxTokens`, `promptChars`, timeout) tersimpan di `AiExtractionSetting`. LLM Monitor batch (read-only) memiliki konfigurasi terpisah untuk provider utama dan dua fallback. |
| **Source Provenance & Integrity Audit** | Setiap field yang ditulis adapter tercatat di `CharacterSourceProvenance` (source, field, lisensi, confidence); sumber roster-only (AniList/Tenrai/jikan-edge/Kitsu/Bangumi/MAL/Shikimori) ditolak menulis field chapter. Audit read-only `audit-lore-coverage.ts` + `diff-lore-snapshots.ts` membandingkan coverage antar-run, `backfill-temporal-ranges.ts` meng-clamp data legacy di luar total chapter, `backfill-legacy-provenance.ts` menandai baris lama sebagai `legacy` alih-alih menebak sumber, dan `backfill-character-images.ts` mengisi potret kosong/rusak secara dry-run default dari AniList, Fandom, alt roster, serta Shikimori (`--shikimori-limit N`, default 30). |
| **Public Reports & Legal Pages** | Form `/contact` mengirim tiket (`spoiler`/`data`/`series`/`other`) ke tabel `Ticket` untuk direview di `/admin/tickets` (tanpa email). Halaman `/terms`, `/privacy`, `/dmca`, dan `/credits` tersedia untuk kebijakan layanan serta atribusi. |
| **Catalog & Lore Coverage Dashboard** | Halaman `/status` menampilkan tingkat kedalaman data per seri (Tier 1–3) dengan filter tier, pencarian, paginasi, dan status sinkronisasi *live*. |
| **Methodology & Attribution Docs** | Halaman `/methodology` dan `/about` (dapat diedit via CMS admin) serta footer global mendokumentasikan model Zero-Spoiler, pipeline Tier 1–3, dan atribusi wajib seluruh sumber data publik. Halaman `/dmca`, `/privacy`, dan `/terms` memakai editor `SitePage` yang sama. |
| **Hardening, SEO & Observability** | Header keamanan CSP, `X-Frame-Options: DENY`, `nosniff`, `robots.ts` (memblokir crawling rute admin), `sitemap.ts` dinamis, metadata OpenGraph/Twitter per seri, batas error global (`error.tsx`), dan probe `/api/health`. |

---

## Arsitektur Sistem

### 1. Model Keamanan Zero-Spoiler (Dua Lapis)

```
Pengguna menggeser slider ke chapter N (atau membuka /media/[id]?chapter=N)
                                 │
                                 ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 1: Chapter Scoping (Backend/Database — wajib)                    │
│ ────────────────────────────────────────────────────────────────────── │
│ • Karakter tampil jika (debutKnown && introducedAtChapter <= N)        │
│   atau !debutKnown (ditampilkan terpisah sebagai "Debut unknown")      │
│ • Temporal Deceased Visibility: karakter yang wafat pada chapter D     │
│   tetap tampil pada chapter D, lalu disembunyikan mulai chapter D+1    │
│   kecuali terdapat status lanjutan/kebangkitan                         │
│ • WHERE validFrom <= N AND (validUntil > N OR validUntil IS NULL)      │
│ • Validasi dua sisi: relasi dibuang jika source/target belum muncul    │
│ • Faction membership mengikuti validitas kemunculan faksi              │
│ • Field internal (validFrom, validUntil, introducedAtChapter) tidak    │
│   pernah dikirim ke client                                             │
└────────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼ (hanya data aktif chapter N yang lolos)
┌────────────────────────────────────────────────────────────────────────┐
│ Layer 2: Sensitivity UI Layer (Frontend — kontrol UX)                  │
│ ────────────────────────────────────────────────────────────────────── │
│ • isSensitive: true dirender tertutup: [Spoiler ▼]                     │
│ • Klik eksplisit untuk expand (▲)                                      │
│ • Edge sensitif dirender garis putus-putus; label disembunyikan        │
│   sampai node/edge dipilih                                             │
│ • State reveal otomatis direset setiap slider chapter bergeser         │
└────────────────────────────────────────────────────────────────────────┘
```

### 2. Kontrak Temporal Database

- `validFrom` — chapter pertama di mana fakta/relasi mulai berlaku (inklusif).
- `validUntil` — chapter pertama di mana fakta/relasi sudah tidak berlaku (eksklusif). Nilai `null` berarti berlaku seterusnya.
- **Contoh kematian:** chapter 1–49 berstatus `Alive` (`validFrom: 1, validUntil: 50`), chapter 50+ berstatus `Deceased` (`validFrom: 50, validUntil: null`).
- **Constraint integritas:** baris dengan `validUntil <= validFrom` atau `validFrom < 1` ditolak otomatis oleh aplikasi (`validateTemporalBounds`).

---

## Dokumentasi Endpoint API

### API Publik

| Method | Endpoint | Deskripsi |
|---|---|---|
| `GET` | `/api/media` | Katalog media dengan filter `q`, `type`, `status`, `rating`, `tier` (`TIER1`–`TIER3`), `featured=1`, serta paginasi `paginated=1&limit=24&offset=0&meta=1` |
| `GET` | `/api/media/[mediaId]` | Header metadata seri beserta daftar relasi `PREQUEL`/`SEQUEL` |
| `GET` | `/api/media/[mediaId]/graph?chapter=N` | Graf relasi bebas-spoiler untuk seri `mediaId` pada chapter `N` |
| `GET` | `/api/pages/[slug]` | Konten halaman statis publik (`about`, `methodology`, `dmca`, `privacy`, `terms`) |
| `POST` | `/api/tickets` | Kirim laporan publik dari `/contact` (`type`: `spoiler`/`data`/`series`/`other`, `message` ≤4000 karakter, `seriesTitle?`, `chapter?`, `replyEmail?`); honeypot `website` diabaikan |
| `GET` | `/api/health` | Probe kesehatan layanan dan koneksi PostgreSQL (`{ ok, db }`) |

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

> **Keamanan respons:** Field internal `validFrom`, `validUntil`, dan `introducedAtChapter` tidak pernah disertakan pada response publik. `relationTypes` menyimpan arah setiap baris relasi (`source`/`target`) agar label asimetris (misalnya *Husband* vs *Wife*) tetap akurat untuk endpoint yang dipilih.

---

## Pengujian

Proyek ini menyediakan 34 file test berbasis assert tanpa framework pengujian eksternal. Setiap file dapat dijalankan sendiri-sendiri:

```bash
npx tsx --test tests/*.test.ts
# atau satu file: npx tsx tests/<nama>.test.ts
```

**Unit / kontrak (tanpa database):**
- `edge-routing`, `graph-layout`, `season-chapters`, `character-timeline` — routing garis, layout chapter-aware, penomoran season/volume, clamp chapter, dan aturan *last appearance*.
- `relations`, `media-relations`, `wiki-relations`, `wiki-host`, `character-wiki-title` — kategori relasi, `PREQUEL`/`SEQUEL` + reuse debut, parser infobox deterministik, resolusi host dan judul halaman MediaWiki.
- `wiki-cache`, `clean-wikitext`, `fandom-transient` — TTL negative cache subdomain wiki, pemotongan wikitext panjang, dan retry kegagalan transient Fandom.
- `anilist-rate`, `anilist-characters`, `catalog-schedule`, `monitor-config` — pacing dan retry 429 AniList, paginasi karakter, penjadwalan catalog sync, serta parser konfigurasi LLM Monitor.
- `security`, `audit-keys`, `name-resolution` — auth/proxy/SSRF, definisi metrik audit dan dedupe, serta regresi resolver nama.
- `gemini-normalize`, `enrich-budget`, `lore-concurrency`, `bangumi-roster`, `alt-image-sources`, `image-backfill`, `purge-guard` — normalisasi output LLM, budget LLM global, paralelisme lore, adapter Bangumi, parser/filter MAL + Shikimori + mirror Tenrai/jikan-edge, exact-tier image backfill, dan guard purge roster kosong.
- `admin-lore-parity`, `api-cache-limit`, `fetch-pool` — paritas admin lore sync, batas cache API, dan pool dispatcher fetch.

**Contract / integration (memerlukan `.env` + PostgreSQL ter-seed):**
- `graph.test.ts` — iterasi chapter $1 \le N \le \text{totalChapters}$ untuk memastikan tidak ada fakta `validFrom > N`, karakter `debutKnown` dengan `introducedAtChapter > N`, karakter wafat yang bocor melewati chapter kematiannya (*deceased visibility*), dangling edge, maupun atribut terlarang (`validFrom`, `validUntil`, `introducedAtChapter`) yang bocor ke payload publik.
- `graph-route.test.ts` — memanggil handler `GET /api/media/[mediaId]/graph` asli: validasi `chapter` (desimal/0/negatif/out-of-range → 400), filter temporal, dan kontrak payload.
- `ai-config.test.ts`, `provider-chain.test.ts`, `provenance-paths.test.ts` — round-trip enkripsi key (tanpa plaintext), dispatch provider dari database, dan guardrail provenance roster-only.

---

## Lisensi, Atribusi & Hak Cipta

Dikembangkan oleh **Graciano Tilaar**. Hak cipta dilindungi undang-undang.

### Atribusi Sumber Data

Constella menggunakan data dari sumber publik berikut dan wajib mencantumkan kreditnya:

| Sumber | Kontribusi | Lisensi |
|---|---|---|
| **[AniList GraphQL API](https://anilist.co)** | Metadata judul, sampul resmi, genre, negara asal, relasi `PREQUEL`/`SEQUEL`, dan status rilis manga/manhwa | ToS AniList (non-komersial) |
| **[Fandom Community Wikis](https://fandom.com)** | Teks profil karakter, biografi, infobox relasi/debut, dan ringkasan alur cerita. Penemuan wiki melalui layanan pencarian resmi `services.fandom.com/unified-search` | [CC-BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| **[Wikipedia](https://en.wikipedia.org)** | Sumber cadangan karakter: artikel "List of ... characters" dan bagian karakter pada artikel seri ketika wiki Fandom tidak memadai | [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| **[Kitsu API](https://kitsu.io)** | Sumber cadangan daftar karakter per media, nama alternatif, potret karakter, dan bio singkat; juga status rilis dan verifikasi identitas seri via mapping `anilist/manga` | Free public API — [Kitsu ToS](https://kitsu.io/terms); database komunitas tanpa lisensi data formal (backend Apache-2.0) |
| **[Tenrai API](https://tenrai.org)** | Mirror MAL `/v1` untuk pencarian manga dan roster/potret MAL (opt-in via backfill/mirror `--sources=tenrai`; fallback urutan pertama) | REST API publik tidak resmi — perlakukan sebagai *gray* |
| **[jikan-edge](https://jikan.lucashdo.com)** | Mirror MAL open-source (schema camelCase `/v1`, cache D1 + stale fallback) untuk roster/potret MAL (opt-in `--sources=jikan-edge`; fallback setelah Tenrai) | MIT (worker) / data MAL proprietary — *gray* |
| **[MyAnimeList](https://myanimelist.net)** | Roster/potret opt-in via halaman HTML karakter (`--sources=mal` atau `MAL_ROSTER=1`); hanya pengisi roster/potret, tidak pernah menulis lore/field chapter | ToS MyAnimeList (proprietary); gunakan sebagai *fallback* hemat, bukan scraping massal |
| **[Shikimori](https://shikimori.io)** | Lookup potret per karakter opt-in saat backfill (exact name/alias + verifikasi relasi seri, pacing ≤700 ms, cooldown saat gagal); tidak pernah menulis lore/field chapter | API publik tidak resmi — perlakukan sebagai *gray* |
| **[Bangumi](https://bangumi.tv)** | Roster/potret opt-in (`--sources=bangumi` atau `BANGUMI_ROSTER=1`); nama karakter aksara asli JP/CN sehingga tidak pernah menulis lore/field chapter | API publik tidak resmi untuk scraping massal — perlakukan sebagai *gray*, hormati ≤1 rps |
| **[MangaUpdates API](https://api.mangaupdates.com)** | Jumlah chapter terkini untuk seri yang masih *ongoing* (AniList melaporkan `chapters: null` untuk seri yang belum tamat) | Public API — [MangaUpdates ToS](https://www.mangaupdates.com/aboutus); database kontribusi sukarelawan tanpa lisensi data formal |
| **[MangaDex API](https://api.mangadex.org/docs/)** | Cadangan jumlah chapter dan status rilis saat MangaUpdates *down* (chapter tertinggi dari rilisan scanlation, verifikasi judul + tipe publikasi, penolakan doujin/spin-off) | Free public API — [MangaDex ToS](https://mangadex.org/compliance) |

**Urutan sumber karakter:** wiki Fandom (dedicated) → section hub Fandom → artikel karakter Wikipedia → bio Kitsu → potret MAL opt-in via HTML → mirror MAL JSON (Tenrai → jikan-edge) bila HTML gagal/tidak diminta → sintesis AI murni. Backfill potret mencoba MAL HTML lalu mirror Tenrai/jikan-edge, kemudian lookup Shikimori per karakter. Teks dari sumber mana pun melewati tahap ekstraksi AI yang sama, sehingga batas chapter temporal tetap ditegakkan identik.

**Urutan jumlah chapter:** AniList → MangaUpdates → MangaDex → Kitsu → nilai tersimpan → *floor* 100 (hanya bila semua sumber gagal). MangaDex otomatis mengambil alih saat circuit breaker MangaUpdates aktif (outage 502/504).

**Blocklist pipeline otomatis (lisensi NC/proprietary):** Namu Wiki (CC-BY-NC-SA), Baidu Baike, TV Tropes, Anime-Planet, MyDramaList, dan MangaUpdates (teks lore). Sumber-sumber ini tidak pernah masuk adapter/roster otomatis; hanya AniList/MangaUpdates/MangaDex yang digunakan untuk metadata chapter sesuai tabel di atas.

**Provenance:** setiap field yang ditulis pipeline sumber dicatat di `CharacterSourceProvenance` (source, field, lisensi, confidence). Sumber roster-only (AniList/Tenrai/jikan-edge/Kitsu/Bangumi/MAL/Shikimori) tidak pernah menulis field chapter — `debutKnown` tetap `false`. Audit coverage read-only: `npx tsx -r dotenv/config scripts/audit-lore-coverage.ts`; backfill potret (dry-run default): `npx tsx -r dotenv/config scripts/backfill-character-images.ts --limit=25`.

**Catatan NO-GO (terbukti 12 Desember 2026; tidak direkomendasikan untuk dicoba ulang tanpa data baru):** halaman hub Fandom (vsbattles/koreanwebtoons/asurascans) — `Category:Characters` kosong dan section karakter interwiki hanya berisi 1 tokoh, roster yield 0/3 seri uji. Bangumi — pencarian judul Inggris tidak menemukan subjek yang cocok, yield 0/10 media 0-karakter; adapter tetap dorman dan `BANGUMI_ROSTER` tidak boleh diaktifkan secara global. Jikan resmi (`api.jikan.moe/v4`) sudah tidak dipakai karena layanan *discontinued* dan endpoint tidak dapat diakses; roster/potret MAL dialihkan ke Tenrai (utama), jikan-edge, dan halaman MAL opt-in.

Atribusi lengkap dapat dilihat pada halaman `/about` dan footer global situs.

### Atribusi Teknologi

Dibangun menggunakan **Next.js 16.4** (App Router), **React 19**, **TypeScript 5**, **Prisma 7.10**, **PostgreSQL 17**, **Tailwind CSS 4**, **Cytoscape.js 3.34**, serta integrasi penyedia LLM yang dapat dikonfigurasi melalui panel admin.
