import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "../redis.js";

const ENDPOINT = "https://graphql.anilist.co";
const TIMEOUT_MS = 8_000;
const MAX_ITEMS = 3;

const TTL_ACTIVE = 60 * 60;
const TTL_STATIC = 60 * 60 * 24 * 7;
const TTL_NOT_FOUND = 60 * 60;

const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(30, "60 s"),
    prefix: "rl:anilist"
});

const allowed = async () => {
    try {
        return (await limiter.limit("all")).success;
    } catch (error) {
        console.error(`Redis AniList limit error: ${error.message}`);
        return true;
    }
};

const MEDIA_QUERY = `
  query ($search: String, $type: MediaType) {
  Page(perPage: 5) {
    media(search: $search, type: $type, sort: SEARCH_MATCH) {
      id
      siteUrl
      type
      format
      status
      episodes
      chapters
      volumes
      season
      seasonYear
      countryOfOrigin
      averageScore
      genres
      synonyms
      title { romaji english native }
      startDate { year }
      nextAiringEpisode { episode airingAt }
      studios(isMain: true) { nodes { name } }
      description(asHtml: false)
    }
  }
}
`;

const CHARACTER_QUERY = `
  query ($search: String) {
  Page(perPage: 5) {
    characters(search: $search) {
      id
      siteUrl
      name { full native alternative }
      description(asHtml: false)
      media(perPage: 3, sort: POPULARITY_DESC) {
        nodes { title { romaji english } }
      }
    }
  }
}
`;

export const request = async (query, variables) => {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(`AniList HTTP ${response.status}`);

  const json = await response.json();
  if (json.errors?.length)
    throw new Error(`AniList: ${json.errors[0].message}`);

  return json.data;
};

export const norm = (s) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const tokenize = (s) => norm(s).split(" ").filter(Boolean);

const matchScore = (query, variants) => {
  const q = norm(query);
  const qTokens = tokenize(q);
  if (!qTokens.length) return 0;

  let best = 0;
  for (const variant of variants) {
    const v = norm(variant);
    if (!v) continue;
    if (v === q) return 3;

    const vTokens = new Set(tokenize(v));
    if (qTokens.every((t) => vTokens.has(t))) best = 2;
  }

  return best;
};

const passStrict = (item, name) =>
  item._score === 3 || (item._score === 2 && tokenize(name).length >= 2);

const STATUS_PRIORITY = { RELEASING: 0, NOT_YET_RELEASED: 1 };

const orderMedia = (items, preferLast) => {
  const list = [...items];

  if (preferLast) {
    list.sort(
      (a, b) =>
        (STATUS_PRIORITY[a.status] ?? 2) - (STATUS_PRIORITY[b.status] ?? 2) ||
        b._score - a._score ||
        (b.startDate?.year ?? 0) - (a.startDate?.year ?? 0),
    );
  } else {
    list.sort((a, b) => b._score - a._score);
  }

  return list.slice(0, MAX_ITEMS);
};

export const cachedSearch = async (key, fetcher) => {
  try {
    const cached = await redis.get(key);
    if (Array.isArray(cached)) return { status: "ok", items: cached 	};
  } catch (error) {
    console.error(`Redis AniList cache error: ${error.message}`);
  }

  if (!(await allowed())) return { status: "unavaliable", items: []   };

  let result;

  try {
    result = await fetcher();
  } catch (error) {
    console.error(`AniList error: ${error.message}`);
    return { status: "unavailable", items: [] };
  }

  const ttl = !result.items.length
    ? TTL_NOT_FOUND
    : result.items.some((i) => STATUS_PRIORITY[i.status] !== undefined)
      ? TTL_ACTIVE
      : TTL_STATIC;

  try {
    await redis.set(key, result.items, { ex: ttl });
  } catch (error) {
    console.error(`Redis AniList cache error: ${error.message}`);
  }

  return { status: "ok", items: result.items };
};

const searchMediaOfType = (name, type) =>
  cachedSearch(`anilist:media:${type}:${norm(name)}`, async () => {
    const data = await request(MEDIA_QUERY, { search: name, type });
    const items = (data?.Page?.media ?? [])
      .map((m) => ({
        ...m,
        _score: matchScore(name, [
          m.title?.romaji,
          m.title?.english,
          m.title?.native,
          ...(m.synonyms ?? []),
        ]),
      }))
      .filter((m) => m._score >= 2);

    return { items };
  });

export const lookupMedia = async (
  name,
  { kind = "anime", preferLatest = false, strict = false, both = false } = {},
) => {
  const clean = String(name ?? "").trim();
  if (!norm(clean) || clean.length > 80) {
    return { status: "not_found", items: [] };
  }

  const types = kind === "manga" ? ["MANGA", "ANIME"] : ["ANIME", "MANGA"];
  let unavailable = false;
    
  const collected = [];

  for (const type of types) {
    const result = await searchMediaOfType(clean, type);

    if (result.status === "unavailable") {
      unavailable = true;
      continue;
    }

    const items = strict
      ? result.items.filter((i) => passStrict(i, clean))
      : result.items;

    if (!items.length) continue;
    if (!both) return { status: "found", items: orderMedia(items, preferLatest) };
    collected.push(...items);
  }
  if (collected.length) return { status: "found", items: orderMedia(collected, preferLatest) };
    
  return { status: unavailable ? "unavailable" : "not_found", items: [] };
};

export const lookupCharacter = async (name, { strict = false } = {}) => {
  const clean = String(name ?? "").trim();

  if (!norm(clean) || clean.length > 80) {
    return { status: "not_found", items: [] };
  }

  const result = await cachedSearch(`anilist:char:${norm(clean)}`, async () => {
    const data = await request(CHARACTER_QUERY, { search: clean });

    const items = (data?.Page?.characters ?? [])
      .map((c) => ({
        ...c,
        _score: matchScore(clean, [
          c.name?.full,
          c.name?.native,
          ...(c.name?.alternative ?? []),
        ]),
      }))
      .filter((c) => c._score >= 2);

    return { items };
  });

  if (result.status === "unavailable") return result;

  const items = (
    strict ? result.items.filter((i) => passStrict(i, clean)) : result.items
  )
    .sort((a, b) => b._score - a._score)
    .slice(0, MAX_ITEMS);

  return { status: items.length ? "found" : "not_found", items };
};

export const lookupEntity = (name, kind, options = {}) =>
  kind === "character"
    ? lookupCharacter(name, options)
    : lookupMedia(name, { ...options, kind });

export const cleanText = (text, max = 500) =>
  String(text ?? "")
    .replace(/~!.*?!~/gs, "[spoiler disembunyikan]")
    .replace(/<[^>]*>/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

export const STATUS_ID = {
  FINISHED: "Selesai",
  RELEASING: "Sedang berlangsung",
  NOT_YET_RELEASED: "Belum rilis",
  CANCELLED: "Dibatalkan",
  HIATUS: "Hiatus",
};

const WIB = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "Asia/Jakarta",
});

const formatMedia = (m, index) => {
  const title = m.title?.romaji ?? m.title?.english ?? m.title?.native ?? "?";
  const alt = [m.title?.english, m.title?.native]
    .filter((t) => t && t !== title)
    .join(" / ");

  const lines = [
    `[${index + 1}] ${title}${alt ? ` (${alt})` : ""}`,
    `Tipe: ${m.format ?? "?"} (${m.type}) | Asal: ${m.countryOfOrigin ?? "?"} | Status: ${STATUS_ID[m.status] ?? m.status ?? "?"}`,
  ];

  if (m.type === "ANIME") {
    lines.push(
      `Episode: ${m.episodes ?? "belum diketahui"}${m.season ? ` | Musim: ${m.season} ${m.seasonYear ?? ""}` : ""}`,
    );
  } else {
    const running = m.status === "RELEASING" || m.status === "HIATUS";
    const unknown = running ? "TIDAK TERSEDIA di AniList (serial masih berjalan, ini bukan berarti belum rilis)" : "tidak diketahui"
    lines.push(
      `Chapter: ${m.chapters ?? unknown} | Volume: ${m.volumes ?? unknown}`,
    );
  }

  const studios = m.studios?.nodes?.map((s) => s.name).filter(Boolean);

  if (studios?.length) lines.push(`Studio: ${studios.join(", ")}`);
  if (m.startDate?.year) lines.push(`Mulai: ${m.startDate.year}`);
  if (m.averageScore) lines.push(`Skor rata-rata: ${m.averageScore / 10}/10`);
  if (m.genres?.length) lines.push(`Genre: ${m.genres.join(", ")}`);

  if (m.nextAiringEpisode) {
    const { episode, airingAt } = m.nextAiringEpisode;
    lines.push(
      `Episode berikutnya: episode ${episode} tayang ${WIB.format(new Date(airingAt * 1000))} WIB`,
    );
  }

  const synopsis = cleanText(m.description);
  if (synopsis) lines.push(`Sinopsis: ${synopsis}`);
  lines.push(`Sumber: ${m.siteUrl}`);

  return lines.join("\n");
};

const formatCharacter = (c, index) => {
  const titles = (c.media?.nodes ?? [])
    .map((n) => n.title?.romaji ?? n.title?.english)
    .filter(Boolean);

  const lines = [
    `[${index + 1}] ${c.name?.full ?? "?"}${c.name?.native ? ` (${c.name.native})` : ""}`,
  ];

  if (titles.length) lines.push(`Muncul di: ${titles.join(", ")}`);

  const description = cleanText(c.description);
  if (description) lines.push(`Deskripsi: ${description}`);
  lines.push(`Sumber: ${c.siteUrl}`);

  return lines.join("\n");
};

export const formatAnilistContext = (items, kind) =>
  items
    .map((item, i) =>
      kind === "character" ? formatCharacter(item, i) : formatMedia(item, i),
    )
    .join("\n\n");