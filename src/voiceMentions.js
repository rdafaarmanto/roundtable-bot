import "dotenv/config";
import { EmbedBuilder } from "discord.js";
import { GiphyFetch } from "@giphy/js-fetch-api";

const QUERIES = [
    { q: "marin kitagawa", keywords: ["marin", "marin kitagawa"] },
    { q: "waguri", keywords: ["waguri"] },
    { q: "spy x family", keywords: ["anya"] },
    { q: "umamusume", keywords: ["umamusume"] },
    { q: "bocchi", keywords: ["bocchi"] },
    { q: "kimetsu no yaiba", keywords: ["kimetsu no yaiba"] },
    { q: "chainsaw man", keywords: ["chainsaw man"] },
    { q: "haikyuu", keywords: ["haikyuu"] },
  	{ q: "anime girl waving", keywords: ["anime"] },
]

const LIMIT_PER_QUERY = 50;
const PAGES = 6;
const MAX_POOL = 500;
const POOL_TTL = 60 * 60 * 1000;
const RETRY_COOLDOWN = 15 * 60 * 1000;
const USER_COOLDOWN = 60 * 1000;

export default function voiceMentions(client) {
  const CREATOR_CHANNEL = process.env.DISCORD_TEMPVOICE_CREATOR_CHANNEL;
  const GIPHY_API = process.env.GIPHY_SDK_API;
  
  const userCooldowns = new Map();

  setInterval(() => {
    const now = Date.now();
    for (const [userId, expiresAt] of userCooldowns) {
        if (now >= expiresAt) userCooldowns.delete(userId);
    }
  }, 10 * 60 * 1000).unref();

  const fetchGif = new GiphyFetch(GIPHY_API);

  let pool = [];
  let bag = [];
  let poolLoadedAt = 0;
  let poolPromise = null;
  let lastAttemptAt = 0;

  const isValidUrl = (url) => 
      typeof url === "string" && URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol);
  
  const shuffle = (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
  }

  const fetchQuery = async ({ q, keywords }) => {
   	  const offset = Math.floor(Math.random() * PAGES) * LIMIT_PER_QUERY;
      const { data } = await fetchGif.search(q, {
          limit: LIMIT_PER_QUERY,
          offset,
          rating: "g",
          lang: "en",
          sort: "relevant"
      });
      
      return data
      	.filter((gif) => {
         	const text = `${gif.title} ${gif.slug}`.toLowerCase();
          	return keywords.some((k) => text.includes(k));
        })
      	.map((gif) =>
        	gif.images?.original?.url ||
            gif.images?.fixed_height?.url ||
           	gif.images?.downsized?.url
        ).filter(isValidUrl);
  };
  
  const refreshPool = async () => {
      const results = await Promise.allSettled(QUERIES.map(fetchQuery));
      const found = new Set();
      
      for (const result of results) {
          if (result.status === "fulfilled") {
              result.value.forEach((url) => found.add(url));
          } else {
              console.error(`Gagal fetch GIF dari Giphy ${result.reason}`);
          }
      }
      
      if (found.size === 0) return;
      
      const known = new Set(pool);
      const fresh = [...found].filter((url) => !known.has(url));
      
      pool = [...pool, ...fresh].slice(-MAX_POOL);
      bag.push(...fresh);
      bag = shuffle(bag);
      poolLoadedAt = Date.now()
  }
  
  const ensurePool = async () => {
      const now = Date.now();
      const isFresh = pool.length > 0 && now - poolLoadedAt < POOL_TTL;
      if (isFresh) return;
      
      if (now - lastAttemptAt < RETRY_COOLDOWN) return;
      
      if (!poolPromise) {
          lastAttemptAt = now;
          poolPromise = refreshPool().finally(() => {
              poolPromise = null;
          });
      }
      await poolPromise;
  }
  
  const getNextGif = async () => {
      await ensurePool();
      
      if (pool.length === 0) return null;
      if (bag.length === 0) bag = shuffle([...pool]);
      
      return bag.pop();
  }

  client.on("voiceStateUpdate", async (oldState, newState) => {
    const member = newState.member;
    const voiceChannel = newState.channel;

    if (!member || !voiceChannel) return;
    if (member.user.bot) return;
    if (oldState.channelId === newState.channelId) return;
    if (voiceChannel.id === CREATOR_CHANNEL) return;

    const textChannel = newState.guild.channels.cache.find(
      (channel) => channel.isTextBased() && channel.name === voiceChannel.name,
    );

    if (!textChannel) return;
      
    const now = Date.now();
    const expiresAt = userCooldowns.get(member.id) ?? 0;
    if (now < expiresAt) return;
      
    userCooldowns.set(member.id, now + USER_COOLDOWN);

    try {
      const embed = new EmbedBuilder()
          .setColor("White")
          .setDescription(`Halo, <@${member.id}>, selamat datang di voice 👋`)
          .setFooter({ text: "Voice Status" })
          .setTimestamp();
      
      const gifUrl = await getNextGif();

      if (gifUrl) embed.setImage(gifUrl);

      await textChannel.send({
        embeds: [embed],
        allowedMentions: { users: [member.id] },
      });
    } catch (error) {
      userCooldowns.delete(member.id);
      console.error("Gagal mengirim notifikasi voice:", error);
    }
  });
}
