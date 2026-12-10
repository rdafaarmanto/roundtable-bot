# Roundtable AI Discord Bot

Roundtable AI adalah bot Discord multifungsi berbasis Node.js yang menyediakan percakapan AI, pencarian web, dukungan informasi anime dan manga, kuis interaktif, terjemahan, fitur voice, dan sistem welcome member.

Bot menggunakan Discord.js, Google Gemini, AniList, Tavily, Giphy, Upstash Redis, dan SQLite.

## Fitur

- **Percakapan AI kontekstual** melalui mention bot.
- **Analisis gambar** untuk gambar Discord berukuran maksimal 5 MB.
- **Riwayat percakapan** yang disimpan secara lokal menggunakan SQLite.
- **Kepribadian AI** dengan gaya `casual`, `formal`, `profesional`, atau mode pakar anime/movie.
- **Pencarian web** opsional dengan Tavily.
- **Informasi anime, manga, dan karakter** melalui AniList dan RAG.
- **Kuis anime** dalam mode pilihan ganda atau ketik jawaban.
- **Leaderboard dan statistik kuis** per server dan per pengguna.
- **Ringkasan** dari pesan Discord terbaru.
- **Terjemahan teks** menggunakan Gemini dan context-menu **Terjemahkan**.
- **Avatar member** beserta like, komentar, dan pengaturan komentar.
- **Welcome greetings ketika member join voice** beserta GIF acak dari Giphy.
- **Pesan welcome otomatis** untuk member baru.
- **Mode maintenance** global atau melalui Redis.
- **Rate limit dan cooldown** untuk percakapan dan integrasi eksternal.

## Persyaratan

- Node.js 20 atau lebih baru direkomendasikan.
- Discord Application dan Bot.
- Google Gemini API key.
- Server Discord untuk pengujian.
- Upstash Redis REST database untuk rate limit dan maintenance.
- Tavily API key jika pencarian web digunakan.
- Giphy SDK API key jika notifikasi GIF voice digunakan.

## Instalasi

1. Masuk ke direktori project:

   ```bash
   cd roundtable-bot
   ```

2. Instal dependensi:

   ```bash
   npm install
   ```

3. Salin file environment:

   ```bash
   copy .env.example .env
   ```

   Pada Linux/macOS atau Git Bash:

   ```bash
   cp .env.example .env
   ```

4. Isi semua variabel yang diperlukan pada `.env`.

## Konfigurasi Discord

1. Buka [Discord Developer Portal](https://discord.com/developers/applications).
2. Buat application baru lalu buka menu **Bot**.
3. Pilih **Reset Token** dan salin token bot.
4. Aktifkan Privileged Gateway Intents:
   - Server Members Intent
   - Message Content Intent
5. Pada halaman OAuth2, salin Client ID.
6. Scroll pada bagian OAuth2 URL Generator, pilih:
   - Scopes: `bot` dan `applications.commands`
   - Permissions minimum: View Channels, Send Messages, Embed Links, Attach Files, Read Message History, Use External Emojis atau berikan langsung akses Administrator bila diperlukan.
7. Undang bot ke server menggunakan generated URL.

ID Discord dapat diperoleh dengan mengaktifkan Developer Mode pada Discord, lalu klik kanan server, channel, atau pengguna dan pilih **Copy ID**.

## Environment Variables

Salin dari `.env.example`, lalu isi nilai berikut:

| Variabel                            | Keterangan                                                                                          | Wajib                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`                     | Token bot Discord                                                                                   | Ya                                                                                        |
| `DISCORD_CLIENT_ID`                 | Client ID bot                                                                                       | Ya                                                                                        |
| `DISCORD_GUILD_ID`                  | ID server                                                                                           | Ya                                                                                        |
| `DISCORD_DEVELOPER_ID`              | User ID developer yang boleh melewati mode maintenance                                              | Opsional                                                                                  |
| `MAINTENANCE`                       | Set `true` untuk mematikan bot untuk semua pengguna kecuali developer                               | Opsional                                                                                  |
| `DISCORD_TEMPVOICE_CREATOR_CHANNEL` | Channel voice yang menjadi pemicu/creator temp voice; ID ini tidak akan diproses sebagai voice baru | Opsional (Untuk server yang menyediakan fitur Temporary Voice Channel dari bot TempVoice) |
| `DISCORD_WELCOME_CHANNEL_ID`        | Channel untuk pesan welcome member baru                                                             | Opsional                                                                                  |
| `DISCORD_RULES_CHANNEL_ID`          | Channel yang ditampilkan sebagai channel aturan pada welcome                                        | Opsional                                                                                  |
| `DISCORD_ANIME_CHANNEL_ID`          | Channel yang secara otomatis menggunakan mode AI Anime Expert                                       | Direkomendasikan                                                                          |
| `DISCORD_MOVIE_CHANNEL_ID`          | Channel yang secara otomatis menggunakan mode AI Movie Expert                                       | Direkomendasikan                                                                          |
| `GEMINI_API_TOKEN`                  | API key Google Gemini                                                                               | Ya                                                                                        |
| `GEMINI_FALLBACK_MODEL`             | Model cadangan saat model utama mengalami error retryable                                           | Opsional                                                                                  |
| `GIPHY_SDK_API`                     | API key Giphy untuk GIF voice mention                                                               | Direkomendasikan                                                                          |
| `TAVILY_API_URL`                    | Endpoint Tavily API                                                                                 | Ya. Diperlukan untuk pencarian web                                                        |
| `TAVILY_API_KEY`                    | API key Tavily                                                                                      | Ya. Diperlukan untuk pencarian web                                                        |
| `UPSTASH_REDIS_REST_URL`            | URL REST Upstash Redis                                                                              | Ya                                                                                        |
| `UPSTASH_REDIS_REST_TOKEN`          | Token Upstash Redis                                                                                 | Ya                                                                                        |

## Menjalankan Bot

### 1. Daftarkan slash command

```bash
npm run dev:register
```

Command akan didaftarkan untuk satu guild berdasarkan `DISCORD_GUILD_ID`. Jalankan kembali setelah mengubah daftar command atau deskripsi pada `src/register-commands.js`.

### 2. Jalankan bot

Development dengan auto-restart:

```bash
npm run dev:index
```

Production/manual:

```bash
node src/index.js
```

Output sukses:

```text
Commands Registered successfully...
```

atau

```
Bot is online
```

## Daftar Command

| Command                            | Keterangan                                |
| ---------------------------------- | ----------------------------------------- |
| `/ping`                            | Memeriksa respons bot                     |
| `/summary [limit]`                 | Merangkum 5–50 pesan terbaru              |
| `/reset`                           | Menghapus riwayat percakapan pengguna     |
| `/image-limit`                     | Melihat kuota gambar harian               |
| `/set-personality style verbosity` | Mengatur gaya dan panjang jawaban AI      |
| `/personality`                     | Melihat preferensi AI pengguna            |
| `/reset-personality`               | Mengembalikan preferensi ke default       |
| `/web-search [enabled]`            | Mengaktifkan pencarian web                |
| `/translate text [to]`             | Menerjemahkan teks ke bahasa tujuan       |
| Context menu **Terjemahkan**       | Menerjemahkan pesan yang diklik           |
| `/avatar [user] [server]`          | Menampilkan avatar pengguna               |
| `/avatar-settings [comments]`      | Mengatur komentar pada avatar             |
| `/anime nama-anime`                | Mencari informasi anime                   |
| `/manga nama-manga`                | Mencari manga, manhwa, manhua, atau novel |
| `/characters nama-karakter`        | Mencari informasi karakter                |
| `/quiz start`                      | Memulai kuis anime                        |
| `/quiz leaderboard [period]`       | Melihat leaderboard kuis                  |
| `/quiz stats [user]`               | Melihat statistik kuis                    |
| `/quiz stop`                       | Menghentikan kuis di channel              |
| `/admin maintenance action`        | Mengubah mode maintenance dari Redis      |
| `/invite-link`                     | Menampilkan link undangan server          |
| `/about`                           | Menampilkan informasi bot                 |
| `/help`                            | Menampilkan daftar fitur dan command      |

## Cara Menggunakan AI Chat

Mention bot pada pesan Discord:

```text
@Roundtable AI Jelaskan teknologi SSD dengan singkat
```

Bot dapat menerima gambar Discord sebagai lampiran. Kuota gambar standar adalah 3 gambar per pengguna per hari berdasarkan zona waktu Asia/Jakarta.

Riwayat percakapan per pengguna dibatasi 10 pesan terbaru. Gunakan `/reset` untuk menghapusnya.

## Penyimpanan Data

SQLite otomatis membuat dan mengelola database pada:

```text
database/database.db
```

File `database.db`, `database.db-shm`, dan `database.db-wal` tidak disertakan ke Git dan sebaiknya dibackup sebelum migration atau deployment ulang.

SQLite menyimpan data berikut:

- Riwayat percakapan
- Kuota dan reservasi penggunaan gambar
- Preferensi kepribadian AI
- Cache ringkasan channel
- Like dan komentar avatar
- Pengaturan avatar dan pencarian web
- Hasil kuis, leaderboard, dan statistik

## Integrasi Eksternal

### Google Gemini

Digunakan untuk percakapan, pencarian, terjemahan, ringkasan, dan fallback AI. Sistem mencoba ulang error server 500/502/503/504 sebelum memakai `GEMINI_FALLBACK_MODEL`.

### Tavily

Digunakan untuk pencarian web pada mode AI Santai, Formal, dan Profesional. Pengguna dapat mengaktifkan atau menonaktifkannya melalui `/web-search`.

### AniList

Digunakan untuk pencarian anime, manga, karakter, dan mode pakar anime. Request dibatasi melalui Redis.

### Giphy

Digunakan untuk GIF acak pada pesan voice. Sistem menyimpan pool GIF sementara dan menerapkan cooldown per pengguna.

### Upstash Redis

Digunakan untuk:

- Cooldown per pengguna
- Global rate limit
- Rate limit AniList
- Status maintenance

Jika Redis tidak tersedia, log error akan ditulis dan rate limit/maintenance Redis umumnya akan gagal terbuka sehingga bot tetap dapat berjalan.

## Troubleshooting

### Bot tidak merespons mention

- Pastikan **Message Content Intent** aktif.
- Pastikan bot punya izin `View Channel` dan `Send Messages`.
- Pastikan `.env` berisi `DISCORD_TOKEN` yang valid.
- Pastikan proses bot masih berjalan.

### Slash command tidak muncul

- Jalankan `npm run dev:register`.
- Pastikan `DISCORD_CLIENT_ID` dan `DISCORD_GUILD_ID` sudah benar.
- Keluarkan cache Discord atau tunggu beberapa saat setelah mendaftarkan command.
- Pastikan bot memiliki scope `applications.commands` saat diundang.

### Kesalahan Redis

- Periksa `UPSTASH_REDIS_REST_URL` dan `UPSTASH_REDIS_REST_TOKEN`.
- Pastikan database Redis dapat diakses dari server/host bot.
- Redis berfungsi sebagai rate limit dan maintenance; sebagian fitur tetap dapat berjalan jika Redis tidak tersedia.

### Kesalahan Gemini

- Periksa `GEMINI_API_TOKEN`.
- Periksa kuota API Google Gemini.
- Periksa nama model pada `GEMINI_FALLBACK_MODEL`.

### Database terkunci atau gagal dibuka

- Pastikan tidak ada beberapa proses bot menggunakan satu file SQLite yang sama.
- Pastikan folder `database/` dapat ditulis.
- Jangan menghapus file database saat bot masih berjalan.

### Welcome atau voice notification tidak dikirim

- Periksa ID channel pada `.env`.
- Pastikan channel memiliki nama atau ID yang sesuai.
- Pastikan bot memiliki izin `View Channel`, `Send Messages`, `Embed Links`, dan `Attach Files`.
- Pastikan channel voice memiliki channel teks dengan nama yang sama untuk voice mention.

## Keamanan

- Jangan commit `.env`, token, API key, atau credential Redis.
- Jangan membagikan database SQLite jika berisi data pengguna.
- Batasi ID developer agar hanya pengguna tepercaya yang dapat melewati maintenance.
- Putar ulang semua token yang pernah terekspos.
- Gunakan secret manager pada deployment production.

## Pengembangan

Sebelum membuat perubahan:

```bash
npm install
npm run dev:register
npm run dev:index
```

Gunakan log terminal untuk memantau error Discord, Redis, Gemini, Tavily, AniList, dan SQLite.
