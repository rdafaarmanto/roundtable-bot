import {
  ActionRowBuilder,
  EmbedBuilder,
  escapeMarkdown,
  MessageFlags,
  StringSelectMenuBuilder,
  time,
  TimestampStyles,
} from "discord.js";
import { cleanText, STATUS_ID } from "./anilist.js";
import {
  getCharacterById,
  getMediaById,
  searchCharacterList,
  searchMediaList,
} from "./anilistBrowse.js";
import { checkCooldown } from "../rate-limit.js";

const EPHEMERAL = MessageFlags.Ephemeral;
const DEFAULT_COLOR = 0xffffff;
const COOLDOWN_MS = 5_000;
const FOOTER = "Data dari AniList.";

const KINDS = {
  anime: { option: "nama-anime", type: "ANIME" },
  manga: { option: "nama-manga", type: "MANGA" },
  character: { option: "nama-karakter" },
};

const FORMAT_ID = {
  TV: "TV",
  TV_SHORT: "TV Pendek",
  MOVIE: "Film",
  SPECIAL: "Spesial",
  OVA: "OVA",
  ONA: "ONA",
  MUSIC: "Musik",
  MANGA: "Manga",
  NOVEL: "Novel",
  ONE_SHOT: "One-shot",
};

const SEASON_ID = {
  WINTER: "Winter",
  SPRING: "Spring",
  SUMMER: "Summer",
  FALL: "Fall",
};

const MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const SENTENCE_END = /[.!?。！？]["')\]]*\s/g;

const clip = (value, max) => String(value ?? "").slice(0, max);

const titleOf = (media) =>
  media.title?.romaji ?? media.title?.english ?? media.title?.native ?? "?";

const colorOf = (hex) => {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  return match ? parseInt(match[1], 16) : DEFAULT_COLOR;
};

const field = (name, value, inline = true) =>
  value ? { name, value: clip(value, 1024), inline } : null;

const mangaTypeLabel = (media) => {
  if (media.format === "NOVEL") return "Novel";
  if (media.format === "ONE_SHOT") return "One-shot";

  return (
    { KR: "Manhwa", CN: "Manhua", TW: "Manhua" }[media.countryOfOrigin] ??
    "Manga"
  );
};

const prepareSynopsis = (description) =>
  cleanText(description, 4000)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)/g, "");

const shorten = (rawText, max, url) => {
  const text = rawText.trim();
  if (text.length <= max) return text;

  const window = text.slice(0, max);

  let cut = -1;
  for (const match of window.matchAll(SENTENCE_END)) {
    cut = match.index + match[0].trimEnd().length;
  }

  if (cut < max * 0.6) cut = window.lastIndexOf(" ");
  if (cut <= 0) cut = max;

  const body = window.slice(0, cut).replace(/[\s,;:–—-]+$/, "");
  const endsSentence = /[.!?。！？]["')\]]*$/.test(body);

  return `${body}${endsSentence ? "" : "…"} [baca selengkapnya](${url})`;
};

const buildMediaEmbed = (media) => {
  const isAnime = media.type === "ANIME";
  const running = media.status === "RELEASING";

  const alt = [media.title?.english, media.title?.native]
    .filter((t) => t && t !== titleOf(media))
    .join(" • ");

  const synopsis = shorten(
    prepareSynopsis(media.description),
    450,
    media.siteUrl,
  );

  const embed = new EmbedBuilder()
    .setColor(colorOf(media.coverImage?.color))
    .setTitle(clip(titleOf(media), 256))
    .setURL(media.siteUrl)
    .setDescription(
      [alt ? `*${escapeMarkdown(clip(alt, 200))}*` : null, synopsis]
        .filter(Boolean)
        .join("\n\n") || "Belum ada sinopsis.",
    )
    .setFooter({ text: FOOTER });

  if (media.coverImage?.large) embed.setThumbnail(media.coverImage.large);
  if (media.bannerImage) embed.setImage(media.bannerImage);

  const genres = (media.genres ?? []).join(", ");
  const score = media.averageScore ? `${media.averageScore / 10}/10` : null;
  const status = STATUS_ID[media.status] ?? media.status;

  const fields = [];

  if (isAnime) {
    const studios = (media.studios?.nodes ?? [])
      .map((s) => s.name)
      .filter(Boolean)
      .join(", ");
    const episodes = media.episodes
      ? `${media.episodes}${media.duration ? ` • ${media.duration} mnt` : ""}`
      : running
        ? "Masih berjalan"
        : null;
    const season = media.season
      ? `${SEASON_ID[media.season] ?? media.season} ${media.seasonYear ?? ""}`.trim()
      : null;

    fields.push(
      field("Tipe", FORMAT_ID[media.format] ?? media.format),
      field("Status", status),
      field("Episode", episodes),
      field("Musim", season),
      field("Studio", studios),
      field("Skor", score),
      field("Genre", genres, false),
    );

    if (media.nextAiringEpisode) {
      const { episode, airingAt } = media.nextAiringEpisode;
      fields.push(
        field(
          "Episode berikutnya",
          `Episode ${episode} • ${time(airingAt, TimestampStyles.LongDateTime)} (${time(airingAt, TimestampStyles.RelativeTime)})`,
          false,
        ),
      );
    }
  } else {
    const start = media.startDate?.year;
    const end = media.endDate?.year;
    const published = start
      ? `${start}${end ? ` – ${end}` : running ? " – sekarang" : ""}`
      : null;

    fields.push(
      field("Tipe", mangaTypeLabel(media)),
      field("Status", status),
      field("Chapter", media.chapters ?? (running ? "Masih berjalan" : null)),
      field("Volume", media.volumes),
      field("Terbit", published),
      field("Skor", score),
      field("Genre", genres, false),
    );
  }

  return embed.addFields(fields.filter(Boolean));
};

const buildCharacterEmbed = (character) => {
  const full = character.name?.full ?? "?";
  const native = character.name?.native;

  const appearances = (character.media?.nodes ?? [])
    .filter((node) => !node.isAdult)
    .map((node) => {
      const title = node.title?.romaji ?? node.title?.english ?? "?";

      return `[${escapeMarkdown(clip(title, 60))}](${node.siteUrl})`;
    })
    .join("\n");

  const birthday = character.dateOfBirth?.month
    ? `${character.dateOfBirth.day ?? ""} ${MONTHS[character.dateOfBirth.month - 1]}`.trim()
    : null;

  const embed = new EmbedBuilder()
    .setColor(DEFAULT_COLOR)
    .setTitle(clip(native ? `${full} (${native})` : full, 256))
    .setURL(character.siteUrl)
    .setDescription(
      shorten(prepareSynopsis(character.description), 500, character.siteUrl) ||
        "Belum ada deskripsi.",
    )
    .setFooter({ text: FOOTER });

  if (character.image?.large) embed.setThumbnail(character.image.large);

  return embed.addFields(
    [
      field("Muncul di", appearances, false),
      field("Gender", character.gender),
      field("Usia", character.age),
      field("Ulang tahun", birthday),
      field(
        "Favorit",
        character.favourites ? String(character.favourites) : null,
      ),
    ].filter(Boolean),
  );
};

const buildEmbed = (kind, item) =>
  kind === "character" ? buildCharacterEmbed(item) : buildMediaEmbed(item);

const optionOf = (kind, item) => {
  if (kind === "character") {
    const firstWork = item.media?.nodes?.[0];
    const detail = firstWork?.title?.romaji ?? firstWork?.title?.english;

    return {
      label: clip(item.name?.full ?? "?", 100),
      value: String(item.id),
      ...(detail ? { description: clip(detail, 100) } : {}),
    };
  }

  const year = item.startDate?.year ?? "?";
  const type =
    kind === "manga"
      ? mangaTypeLabel(item)
      : (FORMAT_ID[item.format] ?? item.format);

  return {
    label: clip(titleOf(item), 100),
    value: String(item.id),
    description: clip(`${type} • ${year}`, 100),
  };
};

const menuRow = (customId, options, currentId) =>
  new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder("Bukan yang kamu mau? Pilih hasil lain")
      .addOptions(
        options.map((option) => ({
          ...option,
          default: option.value === String(currentId),
        })),
      ),
  );

const search = (kind, name) =>
  kind === "character"
    ? searchCharacterList(name)
    : searchMediaList(name, KINDS[kind].type);

const makeHandler = (kind) => async (interaction) => {
  const name = interaction.options.getString(KINDS[kind].option, true).trim();

  if (!name) {
    return interaction.reply({
      content: "Nama tidak boleh kosong.",
      flags: EPHEMERAL,
    });
  }

  if (!(await checkCooldown(interaction.user.id, "lookup", COOLDOWN_MS))) {
    return interaction.reply({
      content: "Tunggu beberapa detik sebelum mencari lagi.",
      flags: EPHEMERAL,
    });
  }

  await interaction.deferReply();

  const result = await search(kind, name);

  if (result.status === "unavailable") {
    return interaction.editReply(
      "Layanan AniList sedang bermasalah. Coba kembali sebentar lagi.",
    );
  }

  if (result.status === "not_found") {
    return interaction.editReply({
      content: `Tidak ada hasil untuk **${escapeMarkdown(clip(name, 80))}**. Coba tulis judul aslinya (romaji atau inggris).`,
      allowedMentions: { parse: [] },
    });
  }

  const [first] = result.items;

  await interaction.editReply({
    embeds: [buildEmbed(kind, first)],
    components:
      result.items.length > 1
        ? [
            menuRow(
              `lookup:${kind}:${interaction.user.id}`,
              result.items.map((item) => optionOf(kind, item)),
              first.id,
            ),
          ]
        : [],
    allowedMentions: { parse: [] },
  });
};

export const handleAnime = makeHandler("anime");
export const handleManga = makeHandler("manga");
export const handleCharacters = makeHandler("character");

export const handleLookupSelect = async (interaction) => {
  const [, kind, ownerId] = interaction.customId.split(":");

  if (!KINDS[kind]) {
    return interaction.reply({
      content: "Pilihan tidak valid.",
      flags: EPHEMERAL,
    });
  }

  if (interaction.user.id !== ownerId) {
    return interaction.reply({
      content:
        "Hanya yang menjalankan command ini yang bisa mengganti hasilnya. Jalankan command sendiri untuk mencari.",
      flags: EPHEMERAL,
    });
  }

  await interaction.deferUpdate();

  const id = Number(interaction.values[0]);
  const result =
    kind === "character" ? await getCharacterById(id) : await getMediaById(id);

  if (result.status !== "found") {
    return interaction.followUp({
      content: "Gagal memuat hasil. Coba kembali sebentar lagi.",
      flags: EPHEMERAL,
    });
  }

  const options = interaction.component.options.map((option) => ({
    label: option.label,
    value: option.value,
    ...(option.description ? { description: option.description } : {}),
  }));

  await interaction.editReply({
    embeds: [buildEmbed(kind, result.items[0])],
    components: [menuRow(interaction.customId, options, id)],
  });
};
