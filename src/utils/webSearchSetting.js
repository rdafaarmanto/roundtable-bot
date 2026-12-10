import { MessageFlags } from "discord.js";
import {
  getUserModelPersonality,
  getWebSearchEnabled,
  setWebSearchEnabled,
} from "../../database/database.js";

const EPHEMERAL = MessageFlags.Ephemeral;

const EXPERT_STYLES = new Set(["animeExpert", "movieExpert"]);

export const handleWebSearchSetting = async (interaction) => {
  const userId = interaction.user.id;
  const requested = interaction.options.getBoolean("enabled");

  if (requested !== null) setWebSearchEnabled(userId, requested);

  const enabled = requested ?? getWebSearchEnabled(userId);
  const style = getUserModelPersonality(userId).style;

  const lines = [
    `Akses internet untuk model: **${enabled ? "aktif" : "nonaktif"}**`,
  ];

  if (enabled) {
    lines.push(
      "Saat kamu mengobrol dengan bot dalam mode Santai, Formal, atau Profesional, bot bisa mencari di web kalau jawabannya butuh informasi terbaru. Sumbernya ditampilkan di akhir jawaban.",
      "Kata kunci pencariannya dikirim ke layanan pencarian pihak ketiga, jadi jangan menulis data pribadi di pesanmu.",
    );
  } else {
    lines.push(
      "Ubah dengan `/web-search enabled:true` atau `/web-search enabled:false`.",
    );
  }

  if (EXPERT_STYLES.has(style)) {
    lines.push(
      "Catatan: modelmu saat ini adalah mode ahli yang sudah punya pencarian web bawaan, jadi pengaturan ini baru berlaku kalau kamu pindah ke mode Santai, Formal, atau Profesional.",
    );
  }

  await interaction.reply({
    content: lines.join("\n\n"),
    flags: EPHEMERAL,
  });
};
