import { getUserModelPersonality } from "../../database/database.js";

const fromEnv = (value, style) =>
  String(value ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .map((id) => [id, style]);

const CHANNEL_STYLES = new Map([
  ...fromEnv(process.env.DISCORD_ANIME_CHANNEL_ID, "animeExpert"),
  ...fromEnv(process.env.DISCORD_MOVIE_CHANNEL_ID, "movieExpert"),
]);

export const getChannelStyle = ({ channelId, parentId } = {}) =>
  CHANNEL_STYLES.get(channelId) ?? CHANNEL_STYLES.get(parentId) ?? null;

export const resolvePersonality = (userId, location) => {
  const personality = getUserModelPersonality(userId);
  const forcedStyle = getChannelStyle(location);

  return forcedStyle
    ? { ...personality, style: forcedStyle, forcedByChannel: true }
    : personality;
};
