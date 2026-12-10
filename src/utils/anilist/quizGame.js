import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  escapeMarkdown,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  time,
  TimestampStyles,
  userMention,
} from "discord.js";
import { cachedSearch, request } from "./anilist.js";
import { checkCooldown } from "../rate-limit.js";
import {
  handleLeaderboard,
  handleStats,
  recordGameResults,
} from "./quizLeaderboard.js";
import { searchMediaList } from "./anilistBrowse.js";
import { redis } from "../redis.js";

const EPHEMERAL = MessageFlags.Ephemeral;

const FORMATS = {
  choice: { roundSeconds: 15, hintAt: [5, 10] },
  typed: { roundSeconds: 30, hintAt: [10, 20] },
};

const DIFFICULTY = {
  easy: { time: 1.2, points: 1, label: "mudah" },
  normal: { time: 1, points: 1, label: "normal" },
  hard: { time: 0.8, points: 1.5, label: "sulit" },
};

const INTRO_MS = 3_000;
const BREAK_MS = 4_000;
const START_COOLDOWN_MS = 30_000;
const MAX_ACTIVE_GAMES = 3;
const MAX_IDLE_ROUNDS = 2;
const MIN_POOL = 12;
const PAGES_PER_GAME = 3;

const SOLO_MIN_POOL = 5;
const TITLE_PAGES = [1, 2, 3];

const TIER_EASY = 20;
const TIER_NORMAL = 50;
const TIER_HARD_SKIP_MAX = 40;

const RECENT_MAX = 150;
const RECENT_TTL_SECONDS = 60 * 60 * 24;
const RECENT_WEIGHT = 10;
const DISTRACTOR_SHARPNESS = 2;

const POINTS = [10, 6, 4];
const POINTS_REST = 2;
const TYPED_POINTS = [15];
const STAGE_MULTIPLIER = [1, 0.7, 0.4];

const MAX_GUESSES_PER_ROUND = 8;
const MAX_GUESS_WORDS = 6;
const MAX_GUESS_LENGTH = 60;

const COLOR = 0xffffff;
const COLOR_OK = 0x57f287;
const COLOR_END = 0x5865f2;

const DIFFICULTY_PAGES = { easy: [1, 6], normal: [1, 12], hard: [10, 35] };

const QUIZ_QUERY = `
query ($page: Int) {
  Page(page: $page, perPage: 50) {
    characters(sort: FAVOURITES_DESC) {
      id gender
      name { first last full native alternative }
      image { large }
      media(perPage: 2, sort: POPULARITY_DESC) {
        nodes { isAdult synonyms title { romaji english native } }
      }
    }
  }
}`;

const isPlayable = (character) => {
  const nodes = character?.media?.nodes ?? [];

  return (
    Boolean(character?.name?.full) &&
    Boolean(character?.image?.large) &&
    !/default/i.test(character.image.large) &&
    nodes.length > 0 &&
    nodes.every(
      (node) => !node.isAdult && (node.title?.romaji || node.title?.english),
    )
  );
};

const shuffle = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const pickPages = (difficulty) => {
  const [min, max] = DIFFICULTY_PAGES[difficulty] ?? DIFFICULTY_PAGES.normal;
  const pages = Array.from({ length: max - min + 1 }, (_, i) => min + i);

  return shuffle(pages).slice(0, PAGES_PER_GAME);
};

const fetchPool = async (difficulty) => {
  const results = await Promise.all(
    pickPages(difficulty).map((page) =>
      cachedSearch(`anilist:v3:quiz:${page}`, async () => {
        const data = await request(QUIZ_QUERY, { page });
        return { items: (data?.Page?.characters ?? []).filter(isPlayable) };
      }),
    ),
  );

  const usable = results.filter((result) => result.status !== "unavailable");
  if (!usable.length)
    return {
      status: "unavailable",
      items: [],
    };

  const seen = new Set();
  const items = [];
  for (const character of usable.flatMap((result) => result.items)) {
    if (seen.has(character.id)) continue;

    seen.add(character.id);
    items.push(character);
  }

  return { status: "ok", items };
};

const TITLE_CHARACTERS_QUERY = `
query ($id: Int, $page: Int) {
  Media(id: $id) {
    isAdult
    characters(page: $page, perPage: 50, sort: [ROLE, FAVOURITES_DESC]) {
      edges {
        role
        node { id gender name { first last full native alternative } image { large } }
      }
    }
  }
}`;

const isSoloPlayable = (character) =>
  Boolean(character?.name?.full) &&
  Boolean(character?.image?.large) &&
  !/default/i.test(character.image.large);

const fetchTitlePool = async (name) => {
  let search = await searchMediaList(name, "ANIME");
  if (search.status === "not_found")
    search = await searchMediaList(name, "MANGA");
  if (search.status !== "found")
    return { status: search.status, items: [], media: null };

  const media = search.items[0];
  const pages = await Promise.all(
    TITLE_PAGES.map((page) =>
      cachedSearch(`anilist:v4:quiztitle:${media.id}:${page}`, async () => {
        const data = await request(TITLE_CHARACTERS_QUERY, {
          id: media.id,
          page,
        });

        if (data?.Media?.isAdult) return { items: [] };

        const edges = data?.Media?.characters?.edges ?? [];

        return {
          items: edges
            .map((edge) => ({ ...edge.node, role: edge.role }))
            .filter(isSoloPlayable),
        };
      }),
    ),
  );

  if (pages.every((page) => page.status === "unavailable")) {
    return { status: "unavailable", items: [], media };
  }

  const seen = new Set();
  const items = [];

  for (const character of pages.flatMap((page) => page.items ?? [])) {
    if (seen.has(character.id)) continue;

    seen.add(character.id);
    items.push(character);
  }

  return { status: items.length ? "found" : "not_found", items, media };
};

export const rankPool = (pool) =>
  [...pool]
    .sort((a, b) => (b.favourites ?? 0) - (a.favourites ?? 0))
    .map((character, i) => ({ ...character, _rank: i }));

export const tierPool = (pool, difficulty) => {
  const ranked = pool.every((c) => Number.isFinite(c._rank))
    ? [...pool].sort((a, b) => a._rank - b._rank)
    : rankPool(pool);
  const n = ranked.length;

  let picked;

  if (difficulty === "easy") {
    picked = ranked.slice(0, TIER_EASY);
  } else if (difficulty === "hard") {
    const start = Math.min(
      Math.max(Math.floor(n * 0.35), 5),
      TIER_HARD_SKIP_MAX,
    );
    const tail = ranked.slice(start);
    const withoutMain = tail.filter((c) => c.role !== "MAIN");
    picked = withoutMain.length >= SOLO_MIN_POOL ? withoutMain : tail;
  } else {
    picked = ranked.slice(0, TIER_NORMAL);
  }

  return picked.length >= SOLO_MIN_POOL ? picked : ranked;
};

const recentKey = (guildId, kind) => `quiz:recent:${guildId}:${kind}`;

const loadRecent = async (guildId, kind) => {
  try {
    const labels = await redis.lrange(
      recentKey(guildId, kind),
      0,
      RECENT_MAX - 1,
    );
    const counts = new Map();

    for (const raw of labels ?? []) {
      const label = String(raw);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }

    return counts;
  } catch (error) {
    console.error(`[quiz] gagal membaca riwayat soal: ${error.message}`);
    return new Map();
  }
};

const rememberQuestions = async (guildId, kind, questions) => {
  const labels = questions.map((question) => question.answer).filter(Boolean);
  if (!labels.length) return;

  try {
    const key = recentKey(guildId, kind);

    await redis.lpush(key, ...labels);
    await redis.ltrim(key, 0, RECENT_MAX - 1);
    await redis.expire(key, RECENT_TTL_SECONDS);
  } catch (error) {
    console.error(`[quiz] gagal menyimpan riwayat soal: ${error.message}.`);
  }
};

export const normalizeGuess = (text) =>
  String(text ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const unique = (list) => [...new Set(list)];

const STOP_TOKENS = new Set([
  "san",
  "kun",
  "chan",
  "sama",
  "the",
  "of",
  "and",
  "dan",
]);

export const buildCharacterAccept = (character, pool = []) => {
  const names = [
    character.name?.full,
    character.name?.native,
    ...(character.name?.alternative ?? []),
  ];
  const full = unique(
    names.filter(Boolean).map(normalizeGuess).filter(Boolean),
  );

  const blockedFamilyName = new Set();

  if (character.name?.last) {
    for (const part of normalizeGuess(character.name.last).split(" ")) {
      if (part) blockedFamilyName.add(part);
    }
  }

  if (pool.length > 1) {
    const wordFrequency = new Map();
    for (const other of pool) {
      const otherWords = unique(
        normalizeGuess(other.name?.full ?? "")
          .split(" ")
          .filter((w) => w.length >= 3),
      );

      for (const word of otherWords) {
        wordFrequency.set(word, (wordFrequency.get(word) ?? 0) + 1);
      }
    }
  }

  const tokens = [];

  if (character.name?.first) {
    const firstNorm = normalizeGuess(character.name.first);
    if (
      firstNorm.length >= 3 &&
      !STOP_TOKENS.has(firstNorm) &&
      !blockedFamilyName.has(firstNorm)
    ) {
      tokens.push(firstNorm);
    }
  } else {
    for (const name of full) {
      const parts = name.split(" ").filter(Boolean);
      if (parts.length < 2) continue;

      for (const part of parts.slice(0, -1)) {
        if (
          part.length >= 3 &&
          !STOP_TOKENS.has(part) &&
          !blockedFamilyName.has(part)
        ) {
          tokens.push(part);
        }
      }
    }
  }

  return { full, tokens: unique(tokens) };
};

export const buildMediaAccept = (node) => {
  const { romaji, english, native } = node.title ?? {};
  const titles = [romaji, english, native, ...(node.synonyms ?? [])].filter(
    Boolean,
  );

  const mainParts = titles
    .map((title) => title.split(/\s*[:：]\s*|\s+[-–]\s+/)[0])
    .map(normalizeGuess)
    .filter((part) => part.length >= 5);

  const full = unique(
    [...titles.map(normalizeGuess), ...mainParts].filter(Boolean),
  );

  return { full, tokens: [] };
};

export const isAcceptedGuess = (guess, accept) => {
  const g = normalizeGuess(guess);
  if (!g || g.length > 80) return false;

  const sorted = (text) => text.split(" ").sort().join(" ");
  const gSorted = sorted(g);

  for (const variant of accept.full) {
    if (g === variant || gSorted === sorted(variant)) return true;
  }

  for (const token of accept.tokens) {
    if (g === token) return true;
  }

  return false;
};

export const maskAnswer = (text, { firstLetterOnly = false } = {}) =>
  String(text)
    .split(/\s+/)
    .map((word, wordIndex) =>
      [...word]
        .map((char, i) => {
          if (!/[\p{L}\p{N}]/u.test(char)) return char;
          const reveal = i === 0 && (!firstLetterOnly || wordIndex === 0);
          return reveal ? char : "_";
        })
        .join(" "),
    )
    .join("   ")
    .slice(0, 150);

const mediaLabel = (node) => {
  const { romaji, english } = node.title ?? {};
  const label =
    romaji && english && romaji !== english
      ? `${romaji} (${english})`
      : (romaji ?? english ?? "?");

  return label.slice(0, 75);
};

const characterLabel = (character) => character.name.full.slice(0, 75);
const workLabel = (character) => mediaLabel(character.media.nodes[0]);

const ROLE_LABEL = {
  MAIN: "karakter utama",
  SUPPORTING: "karakter pendukung",
  BACKGROUND: "karakter latar",
};

const soloHint = (character, difficulty) => {
  const role = ROLE_LABEL[character.role];
  const gender = character.gender ? escapeMarkdown(character.gender) : null;

  if (difficulty === "hard") {
    if (gender) return `Gender: **${gender}**`;
    if (role) return `Peran: **${role}**`;
  } else {
    const parts = [];
    if (role) parts.push(`Peran: **${role}**`);
    if (gender) parts.push(`Gender: **${gender}**`);
    if (parts.length) return parts.join(" • ");
  }

  return `Nama karakter ini diawali dengan huruf **${escapeMarkdown([...character.name.full][0])}**.`;
};

const characterHint = (character, solo, difficulty) =>
  solo
    ? soloHint(character, difficulty)
    : `Karakter ini muncul di **${escapeMarkdown(workLabel(character))}**.`;

const makeQuestion = (character, { prompt, hint, correct, wrong }) => {
  const options = shuffle([correct, ...wrong]);

  return {
    prompt,
    hint,
    image: character.image.large,
    options,
    correctIndex: options.indexOf(correct),
    answer: correct,
  };
};

const pickDistractors = (
  candidates,
  { labelOf, usage, penaltyOf = () => 0, exclude },
) => {
  const seen = new Set([exclude]);
  const entries = [];

  for (const item of candidates) {
    const label = labelOf(item);
    if (seen.has(label)) continue;
    seen.add(label);

    const score = (usage.get(label) ?? 0) + penaltyOf(item);
    entries.push({ label, weight: Math.exp(-DISTRACTOR_SHARPNESS * score) });
  }

  const picked = [];

  while (picked.length < 3 && entries.length) {
    const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = Math.random() * total;
    let index = 0;

    for (; index < entries.length - 1; index++) {
      roll -= entries[index].weight;
      if (roll <= 0) break;
    }

    picked.push(entries.splice(index, 1)[0].label);
  }

  return picked;
};

const GENDER_PENALTY = { easy: 0.25, normal: 0.5, hard: 1 };

const similarityPenalty = (
  character,
  other,
  candidates,
  { solo, difficulty },
) => {
  const sameGender = Boolean(other.gender) && other.gender === character.gender;
  let penalty = sameGender
    ? 0
    : (GENDER_PENALTY[difficulty] ?? GENDER_PENALTY.normal);

  if (difficulty === "hard") {
    if (character.role && other.role && character.role !== other.role)
      penalty += 0.5;

    if (
      solo &&
      Number.isFinite(character._rank) &&
      Number.isFinite(other._rank)
    ) {
      penalty +=
        Math.abs(character._rank - other._rank) /
        Math.max(candidates.length, 1);
    }
  }

  return penalty;
};

const characterQuestion = (
  character,
  candidates,
  usage,
  { solo = false, difficulty = "normal" } = {},
) => {
  const correct = characterLabel(character);

  const wrong = pickDistractors(
    candidates.filter((p) => p.id !== character.id),
    {
      labelOf: characterLabel,
      usage,
      penaltyOf: (p) =>
        similarityPenalty(character, p, candidates, { solo, difficulty }),
      exclude: correct,
    },
  );

  return wrong.length === 3
    ? makeQuestion(character, {
        prompt: "Siapa nama karakter ini?",
        hint: characterHint(character, solo, difficulty),
        correct,
        wrong,
      })
    : null;
};

const animeQuestion = (character, candidates, usage) => {
  const correct = workLabel(character);
  const wrong = pickDistractors(candidates, {
    labelOf: workLabel,
    usage,
    exclude: correct,
  });

  return wrong.length === 3
    ? makeQuestion(character, {
        prompt: "Karakter ini berasal dari anime atau manga apa?",
        hint: `Nama karakter ini: **${escapeMarkdown(character.name.full)}**.`,
        correct,
        wrong,
      })
    : null;
};

const typedQuestion = (
  character,
  mode,
  { solo = false, difficulty = "normal", pool = [] } = {},
) => {
  if (mode === "anime") {
    const node = character.media.nodes[0];

    return {
      prompt:
        "Karakter ini berasal dari anime atau manga apa? Ketik jawabanmu.",
      hint: `Nama karakter ini: **${escapeMarkdown(character.name.full)}**.`,
      image: character.image.large,
      answer: mediaLabel(node),
      primary: node.title?.romaji ?? node.title?.english ?? "?",
      accept: buildMediaAccept(node),
    };
  }

  return {
    prompt: "Siapa nama karakter ini? Ketik jawabanmu.",
    hint: characterHint(character, solo, difficulty),
    image: character.image.large,
    answer: characterLabel(character),
    primary: character.name.full,
    accept: buildCharacterAccept(character, pool),
  };
};

export const buildQuestions = (
  pool,
  mode,
  rounds,
  format = "choice",
  {
    solo = false,
    difficulty = "normal",
    distractors = null,
    recent = new Map(),
  } = {},
) => {
  const labelOf = mode === "anime" ? workLabel : characterLabel;
  const candidates = distractors ?? pool;

  const usage = new Map(
    [...recent].map(([label, count]) => [label, count * RECENT_WEIGHT]),
  );

  if (format === "typed") {
    const ordered = shuffle(pool).sort(
      (a, b) => (usage.get(labelOf(a)) ?? 0) - (usage.get(labelOf(b)) ?? 0),
    );
    const questions = [];

    for (const character of ordered) {
      if (questions.length >= rounds) break;

      const question = typedQuestion(character, mode, {
        solo,
        difficulty,
        pool,
      });
      if (!questions.some((q) => q.answer === question.answer))
        questions.push(question);
    }

    return questions;
  }

  const remaining = shuffle(pool);
  const questions = [];

  while (questions.length < rounds && remaining.length) {
    remaining.sort(
      (a, b) => (usage.get(labelOf(a)) ?? 0) - (usage.get(labelOf(b)) ?? 0),
    );
    const character = remaining.shift();

    const question =
      mode === "anime"
        ? animeQuestion(character, candidates, usage)
        : characterQuestion(character, candidates, usage, { solo, difficulty });

    if (!question || questions.some((q) => q.answer === question.answer))
      continue;

    questions.push(question);

    for (const option of question.options) {
      usage.set(option, (usage.get(option) ?? 0) + 1);
    }
  }

  return questions;
};

const games = new Map();

export const timingFor = ({ format, difficulty }) => {
  const base = FORMATS[format] ?? FORMATS.choice;
  const factor = (DIFFICULTY[difficulty] ?? DIFFICULTY.normal).time;

  return {
    roundSeconds: Math.round(base.roundSeconds * factor),
    hintAt: base.hintAt.map((seconds) => Math.round(seconds * factor)),
  };
};

export const scaledPoints = (rank, stage, table = POINTS) =>
  Math.max(
    1,
    Math.round(
      (table[rank] ?? POINTS_REST) *
        (STAGE_MULTIPLIER[stage] ?? STAGE_MULTIPLIER.at(-1)),
    ),
  );

const pointsFor = (game, rank, stage, table) =>
  Math.max(1, Math.round(scaledPoints(rank, stage, table) * game.pointFactor));

const roundTitle = (game) => `Ronde ${game.index + 1}/${game.questions.length}`;

const roundEmbed = (game, round) => {
  const typed = game.format === "typed";

  const lines = [
    `**${round.question.prompt}**`,
    `${typed ? "Ketik langsung di channel ini. " : ""}Waktu habis ${time(round.endsAt, TimestampStyles.RelativeTime)}`,
  ];

  if (game.title) lines.unshift(`Dari: **${escapeMarkdown(game.title)}**.`);

  if (round.hintsShown.length) lines.push("", ...round.hintsShown);

  const points = typed
    ? `Jawaban benar pertama mendapat ${scaledPoints(0, round.stage, TYPED_POINTS)} poin`
    : `Jawaban benar tercepat sekarang: ${scaledPoints(0, round.stage)} poin`;

  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(roundTitle(game))
    .setDescription(lines.join("\n"))
    .setImage(round.question.image)
    .setFooter({ text: `${points} • Petunjuk mengurangi poin.` });
};

const answerButtons = (
  game,
  question,
  { revealed = false, eliminated = new Set() } = {},
) =>
  new ActionRowBuilder().addComponents(
    question.options.map((option, i) =>
      new ButtonBuilder()
        .setCustomId(`quiz:ans:${game.id}:${game.index}:${i}`)
        .setLabel(`${["A", "B", "C", "D"][i]}. ${option}`.slice(0, 80))
        .setStyle(
          revealed && i === question.correctIndex
            ? ButtonStyle.Success
            : ButtonStyle.Secondary,
        )
        .setDisabled(revealed || eliminated.has(i)),
    ),
  );

const componentsFor = (game, round, { revealed = false } = {}) =>
  game.format === "typed"
    ? []
    : [
        answerButtons(game, round.question, {
          revealed,
          eliminated: round.eliminated,
        }),
      ];

const queueEdit = (game, round) => {
  round.editing = round.editing
    .then(() => {
      if (round.finished) return null;

      return round.message.edit({
        embeds: [roundEmbed(game, round)],
        components: componentsFor(game, round),
      });
    })
    .catch((error) =>
      console.error(`[quiz] gagal memperbarui petunjuk: ${error.message}`),
    );
};

const revealHint = (game, round, stageIndex) => {
  if (game.ended || game.round !== round || round.finished) return;

  round.stage = stageIndex + 1;

  if (stageIndex === 0) {
    round.hintsShown.push(`**Petunjuk 1:** ${round.question.hint}`);
  } else if (game.format === "typed") {
    round.hintsShown.push(
      `**Petunjuk 2:** huruf pertama tiap kata\n\`${maskAnswer(round.question.primary)}\``,
    );
  } else {
    const wrongIndexes = round.question.options
      .map((_, i) => i)
      .filter((i) => i !== round.question.correctIndex);

    round.eliminated = new Set(shuffle(wrongIndexes).slice(0, 2));
    round.hintsShown.push(
      "**Petunjuk 2:** dua pilihan yang salah dihilangkan.",
    );
  }

  queueEdit(game, round);
};

const runRound = async (game) => {
  if (game.ended) return;

  game.index += 1;
  if (game.index >= game.questions.length) return endGame(game, "finished");

  const { roundSeconds, hintAt } = timingFor(game);
  const question = game.questions[game.index];

  const round = {
    question,
    endsAt: Math.floor(Date.now() / 1000) + roundSeconds,
    answers: new Map(),
    correct: [],
    stage: 0,
    eliminated: new Set(),
    hintsShown: [],
    finished: false,
    editing: Promise.resolve(),
    message: null,
    hintTimers: [],
  };

  game.round = round;

  try {
    round.message = await game.channel.send({
      embeds: [roundEmbed(game, round)],
      components: componentsFor(game, round),
    });
  } catch (error) {
    console.error(`[quiz] gagal mengirim soal: ${error.message}`);
    return endGame(game, "error");
  }

  if (game.ended) return;

  round.hintTimers = hintAt.map((seconds, i) =>
    setTimeout(() => revealHint(game, round, i), seconds * 1000),
  );

  game.timer = setTimeout(() => finishRound(game), roundSeconds * 1000);
};

const finishRound = async (game) => {
  const round = game.round;
  if (game.ended || !round || round.finished) return;

  round.finished = true;
  clearTimeout(game.timer);
  round.hintTimers.forEach(clearTimeout);

  await round.editing;
  if (game.ended) return;

  const { question, answers, correct, message } = round;

  game.idleRounds = answers.size === 0 ? game.idleRounds + 1 : 0;
  game.roundsFinished += 1;

  const winners = correct.length
    ? correct.map((c) => `${userMention(c.userId)} +${c.points}`).join("\n")
    : "Tidak ada yang menjawab dengan benar.";

  const embed = new EmbedBuilder()
    .setColor(correct.length ? COLOR_OK : COLOR)
    .setTitle(roundTitle(game))
    .setDescription(
      `Jawaban: **${escapeMarkdown(question.answer)}**\n\n${winners}`,
    )
    .setImage(question.image);

  await message
    .edit({
      embeds: [embed],
      components: componentsFor(game, round, { revealed: true }),
    })
    .catch((error) =>
      console.error(`[quiz] gagal memperbarui soal: ${error.message}`),
    );

  game.round = null;

  if (game.idleRounds >= MAX_IDLE_ROUNDS) return endGame(game, "idle");

  game.timer = setTimeout(() => runRound(game), BREAK_MS);
};

const endGame = async (game, reason) => {
  if (game.ended) return;

  game.ended = true;
  clearTimeout(game.timer);
  games.delete(game.channelId);

  const round = game.round;
  if (round) {
    round.finished = true;
    round.hintTimers.forEach(clearTimeout);

    if (round.message && game.format === "choice") {
      await round.editing;
      await round.message
        .edit({ components: componentsFor(game, round, { revealed: true }) })
        .catch(() => {});
    }
  }

  const record = recordGameResults(game, reason);
  const medals = ["🥇", "🥈", "🥉"];
  const ranking = [...game.scores.entries()]
    .sort((a, b) => b[1].points - a[1].points || b[1].correct - a[1].correct)
    .slice(0, 10);

  const board = ranking.length
    ? ranking
        .map(
          ([userId, s], i) =>
            `${medals[i] ?? `${i + 1}.`} ${userMention(userId)} • ${s.points} poin (${s.correct} benar.)`,
        )
        .join("\n")
    : "Belum ada skor.";

  const note = {
    finished: "Semua ronde selesai.",
    stopped: "Game dihentikan.",
    idle: "Game dihentikan otomatis karena tidak ada yang menjawab.",
    error: "Game dihentikan karena bot gagal mengirim pesan di channel ini.",
  }[reason];

  const embed = new EmbedBuilder()
    .setColor(COLOR_END)
    .setTitle("Papan skor")
    .setDescription(`${note}\n\n${board}`)
    .setFooter({ text: record.note });

  await game.channel
    .send({ embeds: [embed], allowedMentions: { parse: [] } })
    .catch((error) =>
      console.error(`[quiz] gagal mengirim papan skor: ${error.message}`),
    );
};

const addScore = (game, userId, points) => {
  const score = game.scores.get(userId) ?? { points: 0, correct: 0 };
  score.points += points;
  score.correct += 1;
  game.scores.set(userId, score);
};

const startGame = async (interaction) => {
  if (!interaction.inGuild() || !interaction.channel?.isTextBased()) {
    return interaction.reply({
      content: "Game ini hanya bisa dimainkan di channel server.",
      flags: EPHEMERAL,
    });
  }

  if (games.has(interaction.channelId)) {
    return interaction.reply({
      content:
        "Sudah ada game yang berjalan di channel ini. Selesaikan atau hentikan game dengan `/quiz stop`.",
      flags: EPHEMERAL,
    });
  }

  if (games.size >= MAX_ACTIVE_GAMES) {
    return interaction.reply({
      content:
        "Terlalu banyak game yang sedang berjalan bersamaan. Coba lagi sebentar.",
      flags: EPHEMERAL,
    });
  }

  const format = interaction.options.getString("format") ?? "choice";
  const mode = interaction.options.getString("mode", true);
  const title = interaction.options.getString("title")?.trim() || null;

  if (
    format === "typed" &&
    !interaction.client.options.intents.has(GatewayIntentBits.MessageContent)
  ) {
    return interaction.reply({
      content:
        "Bot membutuhkan Message Content Intent. Aktifkan di Developer Portal.",
      flags: EPHEMERAL,
    });
  }

  if (title && mode !== "character") {
    return interaction.reply({
      content:
        "Opsi `title` hanya bisa dipakai pada mode tebak nama karakter. Di mode tebak anime, jawabannya akan selalu anime yang sama.",
      flags: EPHEMERAL,
    });
  }

  const me =
    interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
  const permissions = interaction.channel.permissionsFor(me);

  if (
    !permissions?.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ])
  ) {
    return interaction.reply({
      content:
        "Bot butuh izin View Channel, Send Messages, dan Embed Links di channel ini.",
      flags: EPHEMERAL,
    });
  }

  if (
    !(await checkCooldown(interaction.user.id, "quiz-start", START_COOLDOWN_MS))
  ) {
    return interaction.reply({
      content: "Tunggu sebentar sebelum memulai game lagi.",
      flags: EPHEMERAL,
    });
  }

  const rounds = interaction.options.getInteger("rounds") ?? 5;
  const difficulty = interaction.options.getString("difficulty") ?? "normal";
  const level = DIFFICULTY[difficulty] ?? DIFFICULTY.normal;

  const game = {
    id: randomUUID().slice(0, 8),
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    channel: interaction.channel,
    ownerId: interaction.user.id,
    participants: new Set(),
    mode,
    format,
    difficulty,
    pointFactor: level.points,
    title: null,
    questions: [],
    index: -1,
    scores: new Map(),
    round: null,
    timer: null,
    idleRounds: 0,
    ended: false,
    roundsFinished: 0,
  };

  games.set(game.channelId, game);

  await interaction.deferReply();

  const kind = title
    ? `${mode}:title:${normalizeGuess(title)}`
    : mode === "anime"
      ? "anime"
      : "character";

  let cover = null;
  let poolSize = 0;

  try {
    const recent = await loadRecent(game.guildId, kind);

    if (title) {
      const found = await fetchTitlePool(title);

      if (found.status === "unavailable") {
        games.delete(game.channelId);
        return interaction.editReply(
          "Layanan sedang bermasalah. Coba kembali sebentar lagi.",
        );
      }

      if (found.status === "not_found" || !found.media) {
        games.delete(game.channelId);
        return interaction.editReply({
          content: `Anime **${escapeMarkdown(title.slice(0, 80))}** tidak ditemukan. Coba cek apakah ada typo pada judul anime atau anime memang tidak tersedia.`,
          allowedMentions: { parse: [] },
        });
      }

      const ranked = rankPool(found.items);
      const items = tierPool(ranked, difficulty);
      poolSize = ranked.length;

      if (items.length < SOLO_MIN_POOL) {
        games.delete(game.channelId);
        return interaction.editReply(
          `Karakter di anime  **${escapeMarkdown(mediaLabel(found.media))}** terlalu sedikit. Coba judul lain.`,
        );
      }

      game.title = mediaLabel(found.media);
      cover = found.media.coverImage?.large ?? null;
      game.questions = buildQuestions(
        items,
        mode,
        Math.min(rounds, items.length),
        format,
        {
          solo: true,
          difficulty,
          distractors: ranked,
          recent,
        },
      );
    } else {
      const pool = await fetchPool(difficulty);

      if (pool.status === "unavailable") {
        games.delete(game.channelId);
        return interaction.editReply(
          "Layanan sedang bermasalah. Coba kembali sebentar lagi.",
        );
      }

      poolSize = pool.items.length;

      const minPool = format === "typed" ? rounds : MIN_POOL;

      game.questions =
        pool.items.length >= minPool
          ? buildQuestions(pool.items, mode, rounds, format, {
              difficulty,
              recent,
            })
          : [];

      if (game.questions.length < Math.min(rounds, 3)) {
        games.delete(game.channelId);
        return interaction.editReply(
          "Gagal menyusun soal. Coba jalankan lagi.",
        );
      }
    }
  } catch (error) {
    games.delete(game.channelId);
    throw error;
  }

  void rememberQuestions(game.guildId, kind, game.questions);

  const { roundSeconds, hintAt } = timingFor(game);
  const multipliers = STAGE_MULTIPLIER.map(
    (m) => `${Math.round(m * 100)}%`,
  ).join(" → ");
  const hard = difficulty === "hard";

  const rules =
    format === "typed"
      ? [
          `${game.questions.length} ronde • ${roundSeconds} detik per ronde`,
          "Ketik nama langsung di channel ini, tanpa command. Penulisan nama harus tepat (urutan nama depan/belakang boleh terbalik).",
          `Jawaban benar pertama mendapat ${pointsFor(game, 0, 0, TYPED_POINTS)} poin. Tiap orang boleh mencoba sampai ${MAX_GUESSES_PER_ROUND} kali per ronde.`,
          `Petunjuk terbuka di detik ke-${hintAt[0]} (teks) dan ke-${hintAt[1]} (${hard ? "huruf pertama" : "huruf pertama tiap kata"}), dan mengurangi poin (${multipliers}).`,
        ]
      : [
          `${game.questions.length} ronde • ${roundSeconds} detik per ronde`,
          "Klik tombol jawaban. Tiap orang hanya bisa menjawab sekali per ronde.",
          `Poin: ${POINTS.map((p) => Math.round(p * game.pointFactor)).join(" / ")} untuk tiga jawaban benar tercepat, lalu ${Math.max(1, Math.round(POINTS_REST * game.pointFactor))}.`,
          `Petunjuk terbuka di detik ke-${hintAt[0]} dan ke-${hintAt[1]}, dan mengurangi poin (${multipliers}).`,
        ];

  const introLines = [...rules];

  if (game.pointFactor !== 1) {
    introLines.push(`Tingkat ${level.label}: poin dikali ${game.pointFactor}.`);
  }

  if (game.title) {
    introLines.unshift(
      `Anime: **${escapeMarkdown(game.title)}** (karakter dari anime ini saja)`,
    );

    if (hard)
      introLines.push(
        "Karakter dipilih dari yang kurang populer, tanpa tokoh utama.",
      );
  }

  if (game.questions.length < rounds) {
    introLines.push(
      `Jumlah ronde dibatasi menjadi ${game.questions.length} karena karakternya terbatas.`,
    );
  }

  const intro = new EmbedBuilder()
    .setColor(COLOR_END)
    .setTitle(
      `${mode === "anime" ? "Tebak anime dari karakter" : "Tebak nama karakter"} • ${format === "typed" ? "Ketik nama" : "Pilihan ganda"}`,
    )
    .setDescription(
      [...introLines, "", `Dimulai oleh ${userMention(game.ownerId)}`].join(
        "\n",
      ),
    );

  if (cover) intro.setThumbnail(cover);

  await interaction.editReply({
    embeds: [intro],
    allowedMentions: {
      parse: [],
    },
  });

  game.timer = setTimeout(() => runRound(game), INTRO_MS);
};

const stopGame = async (interaction) => {
  const game = games.get(interaction.channelId);

  if (!game) {
    return interaction.reply({
      content: "Tidak ada game yang sedang berjalan di channel ini.",
      flags: EPHEMERAL,
    });
  }

  const allowed =
    interaction.user.id === game.ownerId ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);

  if (!allowed) {
    return interaction.reply({
      content:
        "Hanya yang memulai game atau moderator yang bisa menghentikan game.",
      flags: EPHEMERAL,
    });
  }

  await interaction.reply({
    content: "Menghentikan game...",
    flags: EPHEMERAL,
  });

  await endGame(game, "stopped");
};

export const handleQuiz = async (interaction) => {
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === "start") return startGame(interaction);
  if (subcommand === "stop") return stopGame(interaction);
  if (subcommand === "leaderboard") return handleLeaderboard(interaction);
  if (subcommand === "stats") return handleStats(interaction);

  return interaction.reply({
    content: "Subcommand tidak dikenal.",
    flags: EPHEMERAL,
  });
};

export const handleQuizButton = async (interaction) => {
  const [, , gameId, roundIndex, optionIndex] = interaction.customId.split(":");
  const game = games.get(interaction.channelId);
  const round = game?.round;

  if (
    !game ||
    game.id !== gameId ||
    !round ||
    round.finished ||
    game.index !== Number(roundIndex)
  ) {
    return interaction.reply({
      content: "Ronde ini sudah berakhir.",
      flags: EPHEMERAL,
    });
  }

  const userId = interaction.user.id;

  if (round.answers.has(userId)) {
    return interaction.reply({
      content: "Kamu sudah menjawab di ronde ini.",
      flags: EPHEMERAL,
    });
  }

  const choice = Number(optionIndex);
  game.participants.add(userId);
  round.answers.set(userId, choice);

  if (choice !== round.question.correctIndex) {
    return interaction.reply({
      content: "Salah! +0 poin",
      flags: EPHEMERAL,
    });
  }

  const points = pointsFor(game, round.correct.length, round.stage);

  round.correct.push({ userId, points });
  addScore(game, userId, points);

  return interaction.reply({
    content: `Benar! +${points} poin`,
    flags: EPHEMERAL,
  });
};

export const handleQuizMessage = async (message) => {
  if (message.author.bot || !message.guildId) return;

  const game = games.get(message.channelId);
  const round = game?.round;

  if (!game || game.format !== "typed" || !round || round.finished) return;

  const text = message.content?.trim();

  if (
    !text ||
    text.length > MAX_GUESS_LENGTH ||
    text.split(/\s+/).length > MAX_GUESS_WORDS
  )
    return;

  const userId = message.author.id;
  const attempts = round.answers.get(userId) ?? 0;

  if (attempts >= MAX_GUESSES_PER_ROUND) return;
  round.answers.set(userId, attempts + 1);
  game.participants.add(userId);

  if (!isAcceptedGuess(text, round.question.accept)) return;

  if (round.correct.length) return;

  const points = pointsFor(game, 0, round.stage, TYPED_POINTS);
  round.correct.push({ userId, points });
  addScore(game, userId, points);

  message.react("✅").catch(() => {});

  await finishRound(game);
};

export const registerQuizMessages = (client) => {
  client.on("messageCreate", (message) => {
    handleQuizMessage(message).catch((error) =>
      console.error(`[quiz] gagal memproses tebakan: ${error}`),
    );
  });
};