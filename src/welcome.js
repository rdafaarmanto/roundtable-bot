import {
  AttachmentBuilder,
  channelMention,
  EmbedBuilder,
  PermissionFlagsBits,
  userMention,
} from "discord.js";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EMBED_COLOR = 0xffffff;

const WELCOME_CHANNEL = process.env.DISCORD_WELCOME_CHANNEL_ID;
const RULES_CHANNEL = process.env.DISCORD_RULES_CHANNEL_ID;
const GUILD = process.env.DISCORD_GUILD_ID;

const MAX_WELCOME_MSG_PER_MINUTE = 10;
const WINDOW_MS = 60_000;
const recentWelcomes = [];

const IMAGE_NAME = "welcome-message.png";
const IMAGE_PATH = fileURLToPath(
  new URL(`./images/${IMAGE_NAME}`, import.meta.url),
);

const WELCOME_TEXT = [
  "Hi {user}!, selamat datang di komunitas Roundtable. Disini kamu bisa membahas tentang berbagai genre game dari Soulslike, MOBA, Roblox, Gacha Games, dan masih banyak lagi. Disini kami juga menyediakan tempat untuk diskusi kpop, anime, film, atau sekedar hanya ingin ngobrol tentang keseharian!",
  "Jangan lupa untuk sempatkan baca aturan-aturan yang berlaku di komunitas yang tersedia di channel {rules} dan pilih roles di **Channels & Roles** kalau terlewat.",
  "Feel free to join and enjoy your stay!",
];

const withinRateCap = () => {
  const now = Date.now();

  while (recentWelcomes.length && now - recentWelcomes[0] > WINDOW_MS) {
    recentWelcomes.shift();
  }

  if (recentWelcomes.length >= MAX_WELCOME_MSG_PER_MINUTE) return false;

  recentWelcomes.push(now);
  return true;
};

const channelRef = (id, fallback) => (id ? channelMention(id) : fallback);

const buildDescription = (member) =>
  WELCOME_TEXT.join("\n\n")
    .replaceAll("{user}", userMention(member.id))
    .replaceAll("{rules}", channelRef(RULES_CHANNEL, "#rules"));

export default function welcome(client) {
  client.on("guildMemberAdd", async (member) => {
    try {
      if (member.user.bot) return;
      if (GUILD && member.guild.id !== GUILD) return;

      const channelId = WELCOME_CHANNEL;

      if (!channelId) return;

      const channel = await member.guild.channels
        .fetch(channelId)
        .catch(() => null);

      if (!channel?.isTextBased()) {
        console.error(
          `Welcome: channel tidak ditemukan atau bukan channel teks.`,
        );

        return;
      }

      const me =
        member.guild.members.me ?? (await member.guild.members.fetchMe());
      const permissions = channel.permissionsFor(me);

      if (
        !permissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.AttachFiles,
        ])
      ) {
        console.error(
          `Welcome: bot tidak punya izin View Channel, Send Messages, dan Embed Links di channel welcome`,
        );

        return;
      }

      if (!withinRateCap()) {
        console.warn(`Welcome: batas per menit tercapai, pesan dilewati.`);

        return;
      }

      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setAuthor({
          name: `Welcome to ${member.guild.name} 👋`,
          iconURL: member.guild.iconURL() ?? undefined,
        })
        .setDescription(buildDescription(member))
        .setFooter({
          text: `Kamu adalah member ke-${member.guild.memberCount} 🫶`,
          iconURL: member.guild.iconURL() ?? undefined,
        })
        .setTimestamp();

      const files = [];

      if (existsSync(IMAGE_PATH)) {
        files.push(new AttachmentBuilder(IMAGE_PATH, { name: IMAGE_NAME }));
        embed.setImage(`attachment://${IMAGE_NAME}`);
      } else {
        console.warn(`Welcome: gambar tidak ditemukan di ${IMAGE_PATH}`);
      }

      await channel.send({
        embeds: [embed],
        files,
        allowedMentions: { users: [member.id] },
      });
    } catch (error) {
      console.error(`Gagal mengirim welcome message: `, error);
    }
  });
}