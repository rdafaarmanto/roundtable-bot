import { EmbedBuilder, escapeMarkdown, MessageFlags, userMention } from "discord.js";
import {
  getQuizLeaderboard,
  getQuizUserStats,
  saveQuizResults,
} from "../../../database/database.js";

const EPHEMERAL = MessageFlags.Ephemeral;
const EMBED_COLOR = 0x5865f2;

export const MIN_RANKED_PLAYERS = 2;
export const MIN_RANKED_ROUNDS = 3;

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const PERIOD_LABEL = { week: "Minggu ini", month: "Bulan ini", all: "Semua" };

export const periodStart = (period, now = Date.now()) => {
  if (period === "all") return 0;

  const wib = new Date(now + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth();
  const day = wib.getUTCDate();

  if (period === "month") return Date.UTC(year, month, 1) - WIB_OFFSET_MS;

  const sinceMonday = (wib.getUTCDay() + 6) % 7;
  return Date.UTC(year, month, day - sinceMonday) - WIB_OFFSET_MS;
};

export const recordGameResults = (game, reason) => {
  if (reason === "error") {
    return {
      saved: false,
      note: "Skor tidak dicatat karena game berhenti akibat error.",
    };
  }

  const players = [...game.participants];

  if (
    players.length < MIN_RANKED_PLAYERS ||
    game.roundsFinished < MIN_RANKED_ROUNDS
  ) {
    return {
      saved: false,
      note: `Skor tidak dicatat di peringkat (butuh minimal ${MIN_RANKED_PLAYERS} pemain dan ${MIN_RANKED_ROUNDS} ronde selesai).`,
    };
  }

  const best = Math.max(
    0,
    ...[...game.scores.values()].map((score) => score.points),
  );

  const rows = players.map((userId) => {
    const score = game.scores.get(userId) ?? { points: 0, correct: 0 };

    return {
      userId,
      points: score.points,
      correct: score.correct,
      won: reason === "finished" && best > 0 && score.points === best,
    };
  });

  try {
    saveQuizResults(game.guildId, game.mode, game.format, rows);
    return {
      saved: true,
      note: "Skor dicatat di papan peringkat. Lihat di /quiz leaderboard.",
    };
  } catch (error) {
    console.error(`[quiz] gagal menyimpan skor: ${error.message}.`);
    return {
      saved: false,
      note: "Skor gagal dicatat karena ada kesalahan di database.",
    };
  }
};

export const handleLeaderboard = async (interaction) => {
  if (!interaction.inGuild()) {
    return interaction.reply({
      content: "Peringkat hanya tersedia di server.",
      flags: EPHEMERAL,
    });
  }

  const period = interaction.options.getString("period") ?? "month";
  const rows = getQuizLeaderboard(interaction.guildId, periodStart(period), 10);

  const medals = ["🥇", "🥈", "🥉"];

  const description = rows.length
    ? rows
        .map(
          (row, i) =>
            `${medals[i] ?? `${i + 1}.`} ${userMention(row.user_id)} • ${row.points} poin • ${row.wins} menang • ${row.games} game`,
        )
        .join("\n")
    : "Belum ada skor di periode ini. Mulai dengan `/quiz start` bersama temanmu!";

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`Leaderboard • ${PERIOD_LABEL[period] ?? PERIOD_LABEL.month}`)
    .setDescription(description)
    .setFooter({ text: "Hanya game dengan minimal 2 pemain yang dihitung." });

  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
};

export const handleStats = async (interaction) => {
  if (!interaction.inGuild()) {
    return interaction.reply({
      content: "Statistik hanya tersedia di server.",
      flags: EPHEMERAL,
    });
  }

  const target = interaction.options.getUser("user") ?? interaction.user;

  if (target.bot) {
    return interaction.reply({
      content: "Bot tidak bisa ikut bermain.",
      flags: EPHEMERAL,
    });
  }

  const fields = ["week", "month", "all"].map((period) => {
    const stats = getQuizUserStats(
      interaction.guildId,
      target.id,
      periodStart(period),
    );

    return {
      name: PERIOD_LABEL[period],
      value: stats.games
        ? `${stats.points} poin • ${stats.correct} benar • ${stats.wins} menang • ${stats.games} game • peringkat #${stats.rank}`
        : "Belum memiliki permainan.",
    };
  });

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setAuthor({
      name: escapeMarkdown(target.displayName ?? target.userName),
      iconURL: target.displayAvatarURL(),
    })
    .setTitle("Statistik Quiz")
    .addFields(fields);

  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
};
