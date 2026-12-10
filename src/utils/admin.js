import { MessageFlags, PermissionFlagsBits } from "discord.js";
import {
  canBypassMaintenance,
  getMaintenanceState,
  setMaintenance,
} from "../maintenance.js";

const EPHEMERAL = MessageFlags.Ephemeral;

const isAuthorized = (interaction) =>
  canBypassMaintenance(interaction.user.id) ||
  (interaction.inGuild() &&
    Boolean(
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator),
    ));

const describeState = ({ env, flag }) => {
  if (env) {
    return "Maintenance **AKTIF** lewat `MAINTENANCE=true` di `.env`. Mode ini hanya bisa diubah dengan mengedit `.env` lalu restart bot.";
  }

  if (flag === null) {
    return "Status maintenance tidak bisa dibaca karena Redis bermasalah.";
  }

  return flag
    ? "Maintenance **AKTIF** (lewat command)"
    : "Maintenance **NONAKTIF**";
};

export const handleAdmin = async (interaction) => {
  if (!isAuthorized(interaction)) {
    return interaction.reply({
      content: "Command ini hanya untuk admin.",
      flags: EPHEMERAL,
    });
  }

  if (interaction.options.getSubcommand() !== "maintenance") {
    return interaction.reply({
      content: "Subcommand tidak dikenal.",
      flags: EPHEMERAL,
    });
  }

  const action = interaction.options.getString("action", true);

  if (action === "status") {
    return interaction.reply({
      content: describeState(await getMaintenanceState()),
      flags: EPHEMERAL,
    });
  }

  try {
    await setMaintenance(action === "on");
  } catch (error) {
    console.error(`Gagal mengubah maintenance: ${error.message}`);

    return interaction.reply({
      content:
        "Gagal mengubah status maintenance karena Redis bermasalah. Coba lagi sebentar.",
      flags: EPHEMERAL,
    });
  }

  console.log(
    `[ADMIN] maintenance ${action} oleh ${interaction.user.username} (${interaction.user.id})`,
  );

  const state = await getMaintenanceState();

  let content =
    action === "on"
      ? "Maintenance **AKTIF**. Member biasa akan menerima pesan maintenance. Hanya developer yang masih bisa memakai bot."
      : "Maintenance **NONAKTIF**";

  if (action === "off" && state.env) {
    content +=
      "\nCatatan: `MAINTENANCE=true` di `.env` masih menyala, jadi bot tetap dalam maintenance sampai kamu mengubahnya dan me-restart bot.";
  }

  return interaction.reply({ content, flags: EPHEMERAL });
};
