import "dotenv/config";

import chatbot from "./chatbot.js";
import interaction from "./interaction.js";
import voiceMentions from "./voiceMentions.js";
import { Client, IntentsBitField, GatewayIntentBits } from "discord.js";
import welcome from "./welcome.js";
import { registerQuizMessages } from "./utils/anilist/quizGame.js";

export const DISCORD_TOKEN = process.env.DISCORD_TOKEN;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    IntentsBitField.Flags.Guilds,
    IntentsBitField.Flags.GuildMembers,
    IntentsBitField.Flags.GuildMessages,
    IntentsBitField.Flags.MessageContent,
  ],
});

welcome(client);
interaction(client);
chatbot(client);
voiceMentions(client);
registerQuizMessages(client);

client.on("ready", (c) => {
  console.log("Bot is online");
});

client.login(DISCORD_TOKEN);
