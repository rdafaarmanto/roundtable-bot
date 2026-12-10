import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  escapeMarkdown,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  time,
  TimestampStyles,
  userMention,
} from "discord.js";
import {
  addAvatarComment,
  clearConversationHistory,
  getAvatarCommentCount,
  getAvatarComments,
  getAvatarCommentsEnabled,
  getAvatarLikeCount,
  getImageQuotaStatus,
  getUserModelPersonality,
  resetUserModelPersonality,
  setAvatarCommentsEnabled,
  setUserModelPersonality,
  toggleAvatarLike,
} from "../database/database.js";
import { DAILY_IMAGE_LIMIT, getJakartaDateKey } from "./utils/limit.js";
import { summarizeMessages } from "./summary.js";
import { splitMessage } from "./utils/splitMessage.js";
import { checkCooldown, checkGlobalLimit } from "./utils/rate-limit.js";
import {
  handleTranslateCommand,
  handleTranslateMessage,
  handleTranslateSelect,
} from "./utils/translateMessage.js";
import {
  canBypassMaintenance,
  isMaintenance,
  MAINTENANCE_MESSAGE,
  shouldAnnounce,
} from "./maintenance.js";
import { handleAdmin } from "./utils/admin.js";
import { handleWebSearchSetting } from "./utils/webSearchSetting.js";
import {
  handleAnime,
  handleCharacters,
  handleLookupSelect,
  handleManga,
} from "./utils/anilist/anilistLookup.js";
import { handleQuiz, handleQuizButton } from "./utils/anilist/quizGame.js";

const EMBED_COLOR = 0xffffff;

const cleanComment = (text) =>
  String(text ?? "")
    .replace(/https?:\/\/\S+/gi, "[tautan dihapus]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

const likeKey = (ownerId, avatarHash) =>
  `${ownerId}:${avatarHash ?? "default"}`;

const handleAvatarCommentModal = async (interaction) => {
  const [, , ownerId, hashPart] = interaction.customId.split(":");
  const text = cleanComment(interaction.fields.getTextInputValue("text"));

  if (!getAvatarCommentsEnabled(ownerId)) {
    return interaction.reply({
      content:
        ownerId === interaction.user.id
          ? "Komentar di avatarmu nonaktif. Aktifkan dengan `/avatar-settings comments:true`."
          : "Pemilik avatar ini belum mengaktifkan komentar.",
      flags: EPHEMERAL,
    });
  }

  if (text.length < 2) {
    return interaction.reply({
      content: "Komentarmu terlalu pendek, minimal dua karakter.",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (!(await checkCooldown(interaction.user.id, "avatar-comment", 15_000))) {
    return interaction.reply({
      content: "Tunggu beberapa detik sebelum berkomentar lagi.",
      flags: MessageFlags.Ephemeral,
    });
  }

  addAvatarComment(likeKey(ownerId, hashPart), interaction.user.id, text);

  return interaction.reply({
    content:
      "Komentarmu tersimpan. Klik tombol komentar lagi untuk melihatnya.",
    flags: MessageFlags.Ephemeral,
  });
};

const handleAvatarButton = async (interaction) => {
  const action = interaction.customId.split(":")[1];

  if (action === "like") {
    const [, , ownerId, hashPart] = interaction.customId.split(":");

    if (!ownerId || !hashPart) {
      return interaction.reply({
        content: "Tombol ini berasal dari versi lama. Jalankan /avatar lagi.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (!(await checkCooldown(interaction.user.id, "avatar-like", 1_500))) {
      return interaction.reply({
        content: "Tunggu beberapa saat untuk pencet like lagi.",
        flags: MessageFlags.Ephemeral,
      });
    }

    const { count } = toggleAvatarLike(
      `${ownerId}:${hashPart}`,
      interaction.user.id,
    );

    const rows = interaction.message.components.map((r) =>
      ActionRowBuilder.from(r),
    );
    rows[0].components[0].setLabel(String(count));

    return interaction.update({ components: rows });
  }

  if (action === "comment") {
    const [, , ownerId, hashPart] = interaction.customId.split(":");

    if (!getAvatarCommentsEnabled(ownerId)) {
      return interaction.reply({
        content:
          ownerId === interaction.user.id
            ? "Komentar di avatarmu nonaktif. Aktifkan dengan `/avatar-settings comments:true`."
            : "Pemilik avatar ini belum mengaktifkan komentar.",
        flags: EPHEMERAL,
      });
    }

    if (!ownerId || !hashPart) {
      return interaction.reply({
        content: "Tombol ini berasal dari versi lama. Jalankan /avatar lagi.",
        flags: MessageFlags.Ephemeral,
      });
    }

    const key = likeKey(ownerId, hashPart);
    const comments = getAvatarComments(key, 5);
    const total = getAvatarCommentCount(key);

    const lines = comments.length
      ? comments.map(
          (c) =>
            `${userMention(c.author_id)} • ${time(Math.floor(c.created_at / 1000), TimestampStyles.RelativeTime)}\n${escapeMarkdown(c.content)}`,
        )
      : ["Jadilah orang pertama untuk berkomentar."];

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`Komentar (${total})`)
      .setDescription(lines.join("\n\n"))
      .setFooter({
        text:
          total > 5
            ? "Menampilkan 5 komentar terbaru"
            : "Komentar • © Roundtable",
      });

    const writeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`avatar:write:${ownerId}:${hashPart}`)
        .setEmoji("✍️")
        .setLabel("Tulis komentar")
        .setStyle(ButtonStyle.Primary),
    );

    return interaction.reply({
      embeds: [embed],
      components: [writeRow],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  if (action === "write") {
    const [, , ownerId, hashPart] = interaction.customId.split(":");

    if (!getAvatarCommentsEnabled(ownerId)) {
      return interaction.reply({
        content:
          ownerId === interaction.user.id
            ? "Komentar di avatarmu nonaktif. Aktifkan dengan `/avatar-settings comments:true`."
            : "Pemilik avatar ini belum mengaktifkan komentar.",
        flags: EPHEMERAL,
      });
    }

    const modal = new ModalBuilder()
      .setCustomId(`avatar:comment-modal:${ownerId}:${hashPart}`)
      .setTitle("Tulis komentar")
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId("text")
            .setLabel("Komentar")
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(2)
            .setMaxLength(200)
            .setRequired(true),
        ),
      );

    return interaction.showModal(modal);
  }

  if (action === "share") {
    return interaction.reply({
      content: `Salin tautan ini untuk membagikan:\n${interaction.message.url}`,
      flags: MessageFlags.Ephemeral,
    });
  }
};

const handleAvatarSettings = async (interaction) => {
  const requested = interaction.options.getBoolean("comments");

  if (requested !== null) {
    setAvatarCommentsEnabled(interaction.user.id, requested);
  }

  const enabled = requested ?? getAvatarCommentsEnabled(interaction.user.id);

  await interaction.reply({
    content:
      `
      Komentar di avatarmu: **${enabled ? "Aktif" : "Nonaktif"}**.\n` +
      "Ubah dengan `/avatar-settings comments:true` atau `comments:false`.\n" +
      (enabled
        ? "Kalau dimatikan lagi, komentar yang sudah ada disembunyikan, bukan dihapus. Komentar tampil lagi kalau kamu mengaktifkannya kembali."
        : ""),
    flags: MessageFlags.Ephemeral,
  });
};

const safeRun = async (interaction, run) => {
  try {
    await run();
  } catch (error) {
    console.error(
      `Error pada ${interaction.commandName ?? interaction.customId}: ${error}`,
    );

    const payload = {
      content: "Maaf, terjadi kesalahan. Silahkan coba lagi nanti.",
      flags: MessageFlags.Ephemeral,
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
  }
};

export default function interaction(client) {
  client.on("interactionCreate", async (interaction) => {
    const isAdminCommand =
      interaction.isChatInputCommand() && interaction.commandName === "admin";

    if (
      !isAdminCommand &&
      (await isMaintenance()) &&
      !canBypassMaintenance(interaction.user.id)
    ) {
      if (interaction.isRepliable()) {
        const isCommand =
          interaction.isChatInputCommand() ||
          interaction.isContextMenuCommand();

        const publicNotice = isCommand && shouldAnnounce(interaction.channelId);

        await interaction
          .reply({
            content: MAINTENANCE_MESSAGE,
            ...(publicNotice ? {} : { flags: MessageFlags.Ephemeral }),
          })
          .catch(() => {});
      }

      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("avatar:"))
      return await handleAvatarButton(interaction);

    if (
      interaction.isModalSubmit() &&
      interaction.customId.startsWith("avatar:comment-modal:")
    )
      return await handleAvatarCommentModal(interaction);

    if (
      interaction.isStringSelectMenu() &&
      interaction.customId.startsWith("translate:to:")
    ) {
      return await handleTranslateSelect(interaction, client);
    }

    if (
      interaction.isMessageContextMenuCommand() &&
      interaction.commandName === "Terjemahkan"
    ) {
      return await handleTranslateMessage(interaction, client);
    }

    if (
      interaction.isStringSelectMenu() &&
      interaction.customId.startsWith("lookup:")
    ) {
      await safeRun(interaction, () => handleLookupSelect(interaction));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("quiz:")) {
      await safeRun(interaction, () => handleQuizButton(interaction));
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "admin") {
      await safeRun(interaction, () => handleAdmin(interaction));

      return;
    }

    if (interaction.commandName === "summary") {
      if (
        !interaction.channel?.isTextBased() ||
        !interaction.channel.messages
      ) {
        await interaction.reply({
          content: "Command ini hanya bisa digunakan di channel teks.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (!(await checkCooldown(interaction.user.id, "summary", 30_000))) {
        await interaction.reply({
          content: "Tunggu 30 detik sebelum memakai `/summary` lagi.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (!(await checkGlobalLimit())) {
        await interaction.reply({
          content: "Bot sedang ramai. Coba lagi nanti dalam beberapa detik.",
        });
        return;
      }

      const limit = interaction.options.getInteger("limit") ?? 20;

      await interaction.deferReply();

      try {
        const messages = await interaction.channel.messages.fetch({
          limit: Math.min(50, Math.max(5, limit)),
        });

        const getSummary = await summarizeMessages(messages);

        const summary =
          typeof getSummary === "string" ? getSummary : getSummary.summary;

        const fromCache =
          typeof getSummary === "string" ? false : getSummary.fromCache;

        const header = fromCache ? "Rangkuman • 📦" : "Rangkuman • ✨";

        const content = `## ${header}\n\n${summary}`;

        const chunks = splitMessage(content);

        for (const [index, chunk] of chunks.entries()) {
          const embed = new EmbedBuilder()
            .setColor("White")
            .setAuthor({
              name: "Roundtable AI Summary",
              iconURL: client.user.displayAvatarURL(),
            })
            .setDescription(chunk)
            .setFooter({
              text: `Roundtable AI Summary • Bagian ${index + 1}/${chunks.length}`,
              iconURL: client.user.displayAvatarURL(),
            })
            .setTimestamp();

          if (index === 0) {
            await interaction.editReply({ embeds: [embed] });
          } else {
            await interaction.followUp({
              embeds: [embed],
            });
          }
        }
      } catch (error) {
        console.error("Gagal membuat summary: ", error);

        await interaction
          .editReply("Maaf, ringkasan gagal dibuat, silahkan coba lagi nanti.")
          .catch(() => {});
      }

      return;
    }

    if (interaction.commandName === "ping") {
      const start = Date.now();

      await interaction.reply({
        content: "Pong! 🚀",
        flags: MessageFlags.Ephemeral,
      });

      const responseTime = Date.now() - start;
      const websocketPing = Math.round(client.ws.ping);

      await interaction.editReply(
        `**Pong!** 🚀\n\n` +
          `Response Time: ${responseTime} ms\n` +
          `WebSocket Ping: ${websocketPing} ms`,
      );

      return;
    }

    if (interaction.commandName === "web-search") {
      await safeRun(interaction, () => handleWebSearchSetting(interaction));

      return;
    }

    if (interaction.commandName === "avatar") {
      const target = interaction.options.getUser("user") ?? interaction.user;
      const wantServer = interaction.options.getBoolean("server") ?? false;

      const member = wantServer
        ? await interaction.guild?.members.fetch(target.id).catch(() => null)
        : null;

      const useServer = Boolean(member?.avatar);
      const source = useServer ? member : target;
      const avatarHash = useServer ? member.avatar : target.avatar;
      const hashPart = avatarHash ?? "default";
      const likes = getAvatarLikeCount(likeKey(target.id, avatarHash));

      const hasCustom = Boolean(avatarHash);
      const animated = avatarHash?.startsWith("a_");

      const url = (extension, size = 4096) =>
        source.displayAvatarURL({ extension, size, forceStatic: false });

      const name = useServer ? member.displayName : target.username;

      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setAuthor({
          name: `@${name}`,
          iconURL: source.displayAvatarURL(),
        })
        .setImage(url(animated ? "gif" : "png", 1024));

      if (wantServer && !useServer)
        embed.setDescription(
          "User ini tidak punya avatar khusus server, jadi yang ditampilkan avatar global.",
        );

      const row = new ActionRowBuilder();

      if (hasCustom) {
        const formats = ["png", "jpg", "webp", ...(animated ? ["gif"] : [])];

        for (const format of formats) {
          row.addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel(format.toUpperCase())
              .setURL(url(format)),
          );
        }
      } else {
        row.addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("Buka gambar asli")
            .setURL(url("png")),
        );
      }

      const commentsOn = getAvatarCommentsEnabled(target.id);

      const actions = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`avatar:like:${target.id}:${hashPart}`)
          .setEmoji("❤️")
          .setLabel(String(likes))
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`avatar:comment:${target.id}:${hashPart}`)
          .setEmoji("💬")
          .setLabel(`Komentar`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!commentsOn),
        new ButtonBuilder()
          .setCustomId("avatar:share")
          .setEmoji("🔗")
          .setLabel("Bagikan")
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.reply({ embeds: [embed], components: [actions, row] });
    }

    if (interaction.commandName === "avatar-settings") {
      await handleAvatarSettings(interaction);
      return;
    }

    if (interaction.commandName === "reset") {
      const deleted = clearConversationHistory(interaction.user.id);

      await interaction.reply({
        content:
          deleted > 0
            ? "**✅ Riwayat percakapanmu berhasil di-reset!**"
            : "**❌ Kamu belum memiliki riwayat percakapan!**",
        flags: MessageFlags.Ephemeral,
      });

      return;
    }

    if (interaction.commandName === "translate") {
      await safeRun(interaction, () =>
        handleTranslateCommand(interaction, client),
      );

      return;
    }

    if (interaction.commandName === "anime") {
      await safeRun(interaction, () => handleAnime(interaction));
      return;
    }

    if (interaction.commandName === "manga") {
      await safeRun(interaction, () => handleManga(interaction));
      return;
    }

    if (interaction.commandName === "characters") {
      await safeRun(interaction, () => handleCharacters(interaction));
      return;
    }

    if (interaction.commandName === "quiz") {
      await safeRun(interaction, () => handleQuiz(interaction));
      return;
    }

    if (interaction.commandName === "image-limit") {
      const usage = getImageQuotaStatus(
        interaction.user.id,
        getJakartaDateKey(),
      );
      const used = usage.used;
      const remaining = Math.max(0, DAILY_IMAGE_LIMIT - used);
      const percentage = Math.min(
        100,
        Math.round((used / DAILY_IMAGE_LIMIT) * 100),
      );

      const embed = new EmbedBuilder()
        .setColor(remaining === 0 ? 0xed4245 : 0xfff)
        .setTitle("🖼️ Limit penggunaan gambar harian")
        .setDescription(`Berikut adalah penggunaan kuota gambar harianmu.`)
        .addFields(
          {
            name: "📊 Penggunaan",
            value: `\`${used}/${DAILY_IMAGE_LIMIT}\` (${percentage}%)`,
            inline: true,
          },
          {
            name: "✅ Tersisa",
            value: `\`${remaining}\` gambar`,
            inline: true,
          },
          {
            name: "📅 Reset",
            value: "Setiap hari pukul 00.00 WIB",
            inline: false,
          },
        )
        .setFooter({
          text: `Kuota Gambar • © Roundtable`,
          iconURL: client.user.displayAvatarURL(),
        })
        .setTimestamp();

      await interaction.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (interaction.commandName === "set-personality") {
      const userId = interaction.user.id;
      const style = interaction.options.getString("style");
      const verbosity = interaction.options.getString("verbosity");

      const styleNames = {
        casual: "Santai",
        formal: "Formal",
        profesional: "Profesional",
        animeExpert: "Anime Expert",
        movieExpert: "Movie Expert",
      };

      const verbosityNames = {
        short: "Singkat",
        balanced: "Seimbang",
        detailed: "Detail",
      };

      try {
        setUserModelPersonality(userId, style, verbosity);

        const embed = new EmbedBuilder()
          .setColor(0x000)
          .setTitle("Preferensi AI Diperbarui")
          .setDescription(
            "Pengaturan kepribadian AI milikmu berhasil disimpan.",
          )
          .addFields(
            {
              name: "Gaya komunikasi",
              value: styleNames[style] ?? "Santai",
              inline: true,
            },
            {
              name: "Panjang jawaban",
              value: verbosityNames[verbosity] ?? "Seimbang",
              inline: true,
            },
          )
          .setFooter({
            text: "Preferensi ini hanya berlaku untuk akunmu.",
            iconURL: client.user.displayAvatarURL(),
          })
          .setTimestamp();

        return interaction.reply({
          embeds: [embed],
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        console.error("Gagal menyimpan personality model: ", error);

        return interaction.reply({
          content:
            "Gagal menyimpan preferensi model AI. Silakan coba lagi nanti.",
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    if (interaction.commandName === "reset-personality") {
      try {
        const deleted = resetUserModelPersonality(interaction.user.id);

        return interaction.reply({
          content: deleted
            ? "✅ Preferensi AI direset. Pengaturan default akan digunakan."
            : "Pengaturan default sudah digunakan, silahkan pilih preferensi khusus menggunakan /set-personality",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        console.error("Gagal mereset personality model: ", error);

        return interaction.reply({
          content:
            "Gagal mereset preferensi model AI. Silakan coba lagi nanti.",
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    if (interaction.commandName === "personality") {
      const personality = getUserModelPersonality(interaction.user.id);

      const styleNames = {
        casual: "Santai",
        formal: "Formal",
        profesional: "Profesional",
        animeExpert: "Anime Expert",
        movieExpert: "Movie Expert",
      };

      const verbosityNames = {
        short: "Singkat",
        balanced: "Seimbang",
        detailed: "Detail",
      };

      const embed = new EmbedBuilder()
        .setColor(0x000)
        .setTitle("✨ Preferensi AI Kamu")
        .addFields(
          {
            name: "Gaya komunikasi",
            value: styleNames[personality.style] ?? "Santai",
            inline: true,
          },
          {
            name: "Panjang jawaban",
            value: verbosityNames[personality.verbosity] ?? "Seimbang",
            inline: true,
          },
        )
        .setFooter({
          text: `Preferensi AI • © Roundtable`,
          iconURL: client.user.displayAvatarURL(),
        });

      return interaction.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (interaction.commandName === "invite-link") {
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle("Link undangan server")
        .setDescription("https://discord.gg/XeM4pKghJu")
        .setFooter({
          text: `© Roundtable`,
          iconURL: client.user.displayAvatarURL(),
        });

      await interaction.reply({
        embeds: [embed],
      });

      return;
    }

    if (interaction.commandName === "about") {
      const developer = process.env.DISCORD_DEVELOPER_ID;
      const devName = developer?.displayName ?? "";
      const embed = new EmbedBuilder()
        .setColor(0x7c83fd)
        .setAuthor({
          name: "Tentang Bot",
          iconURL: client.user.displayAvatarURL(),
        })
        .setTitle(`✦ Roundtable AI`)
        .setDescription(
          ["Bot AI ekslusif untuk server discord Roundtable.\n", ""].join("\n"),
        )
        .setThumbnail(client.user.displayAvatarURL({ size: 256 }))
        .addFields(
          {
            name: "🧠 Model AI",
            value: "**Google Gemini 3.5**",
            inline: true,
          },
          {
            name: "🤖 Teknologi",
            value: "**Node.js**\n**Discord.js**\n**Redis**",
            inline: true,
          },
          {
            name: "🚀 Uptime",
            value: `<t:${Math.floor(client.readyTimestamp / 1000)}:R>`,
            inline: true,
          },
          {
            name: "❓ Cara Menggunakan",
            value: [
              "> Mention bot untuk memulai percakapan.",
              "> Lampirkan gambar jika ingin meminta analisis visual.",
              "> Ketik `/help` untuk melihat command lain yang tersedia.",
            ].join("\n"),
            inline: false,
          },
        )
        .setFooter({
          text: `© Roundtable • Developed by ${devName}`,
          iconURL: client.user.displayAvatarURL(),
        })
        .setTimestamp();

      return interaction.reply({
        embeds: [embed],
      });
    }

    if (interaction.commandName === "help") {
      const developer = process.env.DISCORD_DEVELOPER_ID;
      const devName = developer?.displayName ?? "";
      const embed = new EmbedBuilder()
        .setColor(0xffff)
        .setAuthor({
          name: "Roundtable AI - Help",
          iconURL: client.user.displayAvatarURL(),
        })
        .setDescription("Panduan command dan fitur yang tersedia pada bot.")
        .addFields(
          {
            name: "💬 AI Chat",
            value:
              "Mention bot untuk memulai percakapan dengan AI.\n" +
              "Bot mendukung percakapan kontekstual dan analisis gambar.\n\n" +
              "Contoh: `@Roundtable AI Berikan saya resep roti bakar.`",
            inline: false,
          },
          {
            name: "🎭 AI Model Personality",
            value:
              "`/personality` — Lihat preferensi model AI yang sedang digunakan.\n" +
              "`/set-personality` — Atur gaya komunikasimu dengan AI.\n" +
              "`/reset-personality` - Kembalikan preferensi model AI ke pengaturan default.",
            inline: false,
          },
          {
            name: "🛠️ Config",
            value:
              "`/reset` — Menghapus riwayat percakapan.\n" +
              "`/summary` — Merangkum riwayat pesan.\n" +
              "`/avatar-settings` — Atur apakah orang lain boleh berkomentar di avatarmu.\n" +
              "`/web-search` — Memberikan model Santai, Formal, dan Profesional akses ke pencarian internet.\n",
            inline: false,
          },
          {
            name: "ℹ️ Info",
            value:
              "`/ping` — Memeriksa latensi bot.\n" +
              "Klik kanan pesan → Apps → `Terjemahkan` — Terjemahkan pesan. Di HP, tahan pesan lalu pilih Apps.\n" +
              "`/translate` — Terjemahkan kalimat ke bahasa lain." +
              "`/image-limit` — Memeriksa kuota gambar harian.\n" +
              "`/invite-link` — Dapatkan link undangan server.\n" +
              "`/about` — Informasi mengenai bot.\n" +
              "`/help` — Daftar fitur dan command yang tersedia pada bot",
            inline: false,
          },
          {
            name: "👤 Anime dan Manga",
            value:
              "`/anime` — Cari info anime.\n" +
              "`/manga` — Cari info manga, manhwa, manhua, atau novel." +
              "`/characters` — Cari info karakter anime atau manga.\n" +
              "`/quiz` — Mulai game tebak-tebakan judul anime dan nama karakter anime",
            inline: false,
          },
        )
        .setFooter({
          text: `© Roundtable • Developed by ${devName}`,
          iconURL: client.user.displayAvatarURL(),
        })
        .setTimestamp();

      await interaction.reply({
        embeds: [embed],
      });

      return;
    }
  });
}
