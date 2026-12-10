import "dotenv/config";

import {
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from "discord.js";
import { LANGUAGES } from "./utils/languages.js";

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID;

const nameOption = (name, description) => (option) =>
  option
    .setName(name)
    .setDescription(description)
    .setRequired(true)
    .setMaxLength(80);

const maintenanceCommand = new SlashCommandBuilder()
  .setName("admin")
  .setDescription("Perintah khusus admin.")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((sub) =>
    sub
      .setName("maintenance")
      .setDescription("Atur mode maintenance bot")
      .addStringOption((option) =>
        option
          .setName("action")
          .setDescription("Aksi")
          .setRequired(true)
          .addChoices(
            { name: "Nyalakan", value: "on" },
            { name: "Matikan", value: "off" },
            { name: "Lihat status", value: "status" },
          ),
      ),
  );

const webSearchCommand = new SlashCommandBuilder()
  .setName("web-search")
  .setDescription(
    "Aktifkan akses internet untuk model Santai, Formal, dan Profesional",
  )
  .addBooleanOption((option) =>
    option
      .setName("enabled")
      .setDescription(
        "Nyalakan atau matikan (kosongkan untuk melihat status).",
      ),
  );

const personalityCommands = [
  new SlashCommandBuilder()
    .setName("set-personality")
    .setDescription("Atur gaya komunikasi mu dengan AI")
    .addStringOption((option) =>
      option
        .setName("style")
        .setDescription("Pilih gaya komunikasi AI.")
        .setRequired(true)
        .addChoices(
          { name: "Santai", value: "casual" },
          { name: "Formal", value: "formal" },
          { name: "Profesional", value: "profesional" },
          { name: "Anime Expert", value: "animeExpert" },
          { name: "Movie Expert", value: "movieExpert" },
        ),
    )
    .addStringOption((option) =>
      option
        .setName("verbosity")
        .setDescription("Pilih panjang jawaban AI.")
        .setRequired(true)
        .addChoices(
          { name: "Singkat", value: "short" },
          { name: "Seimbang", value: "balanced" },
          { name: "Detail", value: "detailed" },
        ),
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName("personality")
    .setDescription("Lihat preferensi model AI yang sedang digunakan.")
    .toJSON(),

  new SlashCommandBuilder()
    .setName("reset-personality")
    .setDescription("Kembalikan preferensi model AI ke pengaturan default.")
    .toJSON(),
];

const avatarCommand = new SlashCommandBuilder()
  .setName("avatar")
  .setDescription("Tampilkan avatar dalam ukuran besar")
  .addUserOption((option) =>
    option.setName("user").setDescription("User yang avatarnya ingin dilihat."),
  )
  .addBooleanOption((option) =>
    option
      .setName("server")
      .setDescription("Tampilkan avatar khusus server jika ada."),
  );

const avatarSettings = new SlashCommandBuilder()
  .setName("avatar-settings")
  .setDescription("Atur pengaturan avatarmu")
  .addBooleanOption((option) =>
    option
      .setName("comments")
      .setDescription(
        "Izinkan orang lain berkomentar di avatarmu (default: mati)",
      ),
  );

const translateForeignToIndonesia = new ContextMenuCommandBuilder()
  .setName("Terjemahkan")
  .setType(ApplicationCommandType.Message);

const translateIndonesiaToForeign = new SlashCommandBuilder()
  .setName("translate")
  .setDescription("Terjemahkan teks ke bahasa lain")
  .addStringOption((option) =>
    option
      .setName("text")
      .setDescription("Teks yang diterjemahkan")
      .setRequired(true)
      .setMaxLength(1000),
  )
  .addStringOption((option) =>
    option
      .setName("to")
      .setDescription("Bahasa tujuan (kosong = otomatis)")
      .addChoices(
        ...LANGUAGES.map((language) => ({
          name: language.name,
          value: language.code,
        })),
      ),
  );

const anilistCommands = [
  new SlashCommandBuilder()
    .setName("anime")
    .setDescription("Cari info anime.")
    .addStringOption(nameOption("nama-anime", "Judul anime yang dicari")),

  new SlashCommandBuilder()
    .setName("manga")
    .setDescription("Cari info manga, manhwa, manhua atau novel.")
    .addStringOption(nameOption("nama-manga", "Judul manga yang dicari")),

  new SlashCommandBuilder()
    .setName("characters")
    .setDescription("Cari info karakter anime atau manga.")
    .addStringOption(nameOption("nama-karakter", "Nama karakter yang dicari")),
];

const quizCommands = new SlashCommandBuilder()
  .setName("quiz")
  .setDescription("Game tebak-tebakan judul anime dan nama karakter")
  .addSubcommand((sub) =>
    sub
      .setName("start")
      .setDescription(
        "Mulai game tebak nama karakter anime atau judul anime di channel ini",
      )
      .addStringOption((option) =>
        option
          .setName("mode")
          .setDescription("Jenis game")
          .setRequired(true)
          .addChoices(
            { name: "Tebak nama karakter", value: "character" },
            { name: "Tebak judul anime dari karakter", value: "anime" },
          ),
      )
      .addStringOption((option) =>
        option
          .setName("format")
          .setDescription("Format jawaban (pilihan ganda atau ketik)")
          .addChoices(
            { name: "Pilihan ganda", value: "choice" },
            { name: "Ketik nama", value: "typed" },
          ),
      )
      .addStringOption((option) =>
        option
          .setName("title")
          .setDescription(
            "Tebak nama karakter berdasarkan satu anime. (Mode khusus tebak nama karakter).",
          )
          .setMinLength(2)
          .setMaxLength(80),
      )
      .addIntegerOption((option) =>
        option
          .setName("rounds")
          .setDescription("Jumlah ronde (default 5)")
          .setMinValue(3)
          .setMaxValue(50),
      )
      .addStringOption((option) =>
        option
          .setName("difficulty")
          .setDescription("Tingkat kesulitan (default normal)")
          .addChoices(
            { name: "Mudah", value: "easy" },
            { name: "Normal", value: "normal" },
            { name: "Sulit", value: "hard" },
          ),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("leaderboard")
      .setDescription("Lihat peringkat quiz")
      .addStringOption((option) =>
        option
          .setName("period")
          .setDescription("Periode (default bulan ini).")
          .addChoices(
            { name: "Minggu ini", value: "week" },
            { name: "Bulan ini", value: "month" },
            { name: "Semua", value: "all" },
          ),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("stats")
      .setDescription("Lihat statistik quiz")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("User yang dilihat (default: kamu.)"),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("stop")
      .setDescription("Hentikan game yang sedang berjalan di channel ini"),
  );

const commands = [
  {
    name: "ping",
    description: "Cek status responsivitas bot.",
  },
  {
    name: "summary",
    description: "Rangkum pembahasan terbaru di channel ini",
    options: [
      {
        name: "limit",
        description: "Jumlah pesan terbaru yang ingin dirangkum",
        type: 4,
        required: false,
        min_value: 5,
        max_value: 50,
      },
    ],
  },
  {
    name: "reset",
    description: "Hapus riwayat percakapanmu dengan bot.",
  },
  {
    name: "image-limit",
    description: "Cek kuota penggunaan gambar harian.",
  },
  maintenanceCommand,
  webSearchCommand,
  ...personalityCommands,
  avatarCommand,
  avatarSettings,
  translateForeignToIndonesia,
  translateIndonesiaToForeign,
  ...anilistCommands,
  quizCommands,
  {
    name: "invite-link",
    description: "Link undangan untuk server Roundtable.",
  },
  {
    name: "about",
    description: "Deskripsi tentang bot.",
  },
  {
    name: "help",
    description: "Daftar command yang tersedia pada bot.",
  },
];

const rest = new REST({ version: "10" }).setToken(TOKEN);

(async () => {
  try {
    console.log("Registering all commands...");

    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
      body: commands,
    });

    console.log("Commands Registered successfully...");
  } catch (error) {
    console.log(error);
  }
})();
