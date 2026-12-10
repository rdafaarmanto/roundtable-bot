import { redis } from "./utils/redis.js";

export const MAINTENANCE_MESSAGE = "Roundtable AI sedang dalam maintenance 🤗.";

const KEY = "bot:maintenance";
const CACHE_MS = 5_000;

const NOTICE_COOLDOWN_MS = 60_000;
const lastNotice = new Map();

let cache = { value: false, at: 0 };

export const isMaintenance = async () => {
  if (process.env.MAINTENANCE === "true") return true;

  if (Date.now() - cache.at < CACHE_MS) return cache.value;

  try {
    const value = (await redis.get(KEY)) === "on";
    cache = { value, at: Date.now() };
    return value;
  } catch (error) {
    console.error(`Redis maintenance error ${error.message}`);
    return false;
  }
};

export const getMaintenanceState = async () => {
  const env = process.env.MAINTENANCE === "true";

  try {
    return { env, flag: (await redis.get(KEY)) === "on" };
  } catch (error) {
    console.error(`Redis maintenance error: ${error.message}`);
    return { env, flag: null };
  }
};

export const setMaintenance = async (on) => {
  if (on) {
    await redis.set(KEY, "on");
  } else {
    await redis.del(KEY);
  }

  cache = { value: on, at: Date.now() };
};

export const canBypassMaintenance = (userId) =>
  Boolean(process.env.DISCORD_DEVELOPER_ID) &&
  userId === process.env.DISCORD_DEVELOPER_ID;

export const shouldAnnounce = (channelId) => {
  const now = Date.now();
  if (now - (lastNotice.get(channelId) ?? 0) < NOTICE_COOLDOWN_MS) return false;

  lastNotice.set(channelId, now);
  return true;
};
