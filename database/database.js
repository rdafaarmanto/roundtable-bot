import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const db = new Database(resolve(currentDir, "./database.db"));

db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

db.exec(
  `
    CREATE TABLE IF NOT EXISTS image_usage (
      user_id TEXT NOT NULL,
      usage_date TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, usage_date)
    );

    CREATE TABLE IF NOT EXISTS image_reservations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      usage_date TEXT NOT NULL,
      count INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'model')),
      content_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_model_personalities (
      user_id TEXT PRIMARY KEY,
      style TEXT NOT NULL DEFAULT 'casual',
      verbosity TEXT NOT NULL DEFAULT 'balanced',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS summary_cache (
      cache_key TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

	CREATE TABLE IF NOT EXISTS user_avatar_likes (
      target_id TEXT NOT NULL,
      liker_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (target_id, liker_id)
    );

    CREATE TABLE IF NOT EXISTS user_avatar_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS avatar_settings (
      user_id TEXT PRIMARY KEY,
      comments_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

	CREATE TABLE IF NOT EXISTS user_web_search (
		user_id TEXT PRIMARY KEY,
		enabled INTEGER NOT NULL DEFAULT 0,
		updated_at INTEGER NOT NULL
	);

	CREATE TABLE IF NOT EXISTS quiz_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      points INTEGER NOT NULL,
      correct INTEGER NOT NULL,
      won INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL,
      format TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversation_user_id ON conversation_messages (user_id, id);

    CREATE INDEX IF NOT EXISTS idx_image_reservations_user_date ON image_reservations (user_id, usage_date);

    CREATE INDEX IF NOT EXISTS idx_summary_cache_expires_at ON summary_cache(expires_at);

	CREATE INDEX IF NOT EXISTS idx_avatar_comments_target ON user_avatar_comments (target_id, id);

	CREATE INDEX IF NOT EXISTS idx_quiz_results_guild_time ON quiz_results (guild_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_quiz_results_user ON quiz_results (user_id, created_at);
  `,
);

const RESERVATION_TTL_MS = 30 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 10;
const DEFAULT_MODEL_PERSONALITY = {
  style: "casual",
  verbosity: "balanced",
};
const SUMMARY_CACHE_TTL_MS = 30 * 60 * 1000;
const SUMMARY_CACHE_MAX_ENTRIES = 100;
const MAX_COMMENTS_PER_AVATAR = 200;
const MAX_OLD_MESSAGE_CHARS = 1200;

const clip = (message) => ({
    ...message,
    parts: message.parts.map((part) => ({
      text:
        part.text.length > MAX_OLD_MESSAGE_CHARS
          ? `${part.text.slice(0, MAX_OLD_MESSAGE_CHARS)}...`
          : part.text,
    })),
});

function normalizeMessage(message) {
  return {
    role: message.role,
    parts: (message.parts ?? [])
      .filter((part) => typeof part.text === "string")
      .map((part) => ({ text: part.text })),
  };
}

export function getConversationHistory(userId) {
  const rows = db
    .prepare(
      `
    SELECT role, content_json
    FROM conversation_messages
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT ?  
  `,
    )
    .all(userId, MAX_HISTORY_MESSAGES);

  const messages = rows.reverse().map((row) => JSON.parse(row.content_json));
  return messages.map((m, i) => (i >= messages.length - 2 ? m : clip(m)));
}

const saveConversationTx = db.transaction(
  (userId, userMessage, modelMessage) => {
    const insert = db.prepare(`
      INSERT INTO conversation_messages(user_id, role, content_json, created_at) VALUES (?,?,?,?)  
    `);

    const now = Date.now();

    for (const message of [userMessage, modelMessage]) {
      const normalized = normalizeMessage(message);

      insert.run(userId, normalized.role, JSON.stringify(normalized), now);
    }

    db.prepare(
      `
      DELETE FROM conversation_messages WHERE user_id = ? AND id NOT IN (SELECT id FROM conversation_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?)  
    `,
    ).run(userId, userId, MAX_HISTORY_MESSAGES);
  },
);

export function saveConversationTurn(userId, userMessage, modelMessage) {
  saveConversationTx(userId, userMessage, modelMessage);
}

export function clearConversationHistory(userId) {
  return db
    .prepare(
      `
    DELETE FROM conversation_messages WHERE user_id = ?  
  `,
    )
    .run(userId).changes;
}

function cleanupExpiredReservations() {
  const clean = Date.now() - RESERVATION_TTL_MS;

  db.prepare(
    `
    DELETE FROM image_reservations
    WHERE created_at < ?  
  `,
  ).run(clean);
}

const reserveTransaction = db.transaction(
  ({ id, userId, date, count, dailyLimit }) => {
    cleanupExpiredReservations();

    const usage = db
      .prepare(
        `
      SELECT count FROM image_usage WHERE user_id = ? AND usage_date = ?
    `,
      )
      .get(userId, date);

    const pending = db
      .prepare(
        `
      SELECT COALESCE(SUM(count), 0) AS count FROM image_reservations WHERE user_id = ? AND usage_date = ?
    `,
      )
      .get(userId, date);

    const used = usage?.count ?? 0;
    const reserved = pending.count;

    if (used + reserved + count > dailyLimit) {
      return false;
    }

    db.prepare(
      `
      INSERT INTO image_reservations(id, user_id, usage_date, count, created_at) VALUES (?,?,?,?,?)
    `,
    ).run(id, userId, date, count, Date.now());

    return true;
  },
);

export function reserveImageQuota(userId, date, count, dailyLimit) {
  const id = randomUUID();
  const allowed = reserveTransaction({
    id,
    userId,
    date,
    count,
    dailyLimit,
  });

  return allowed ? id : null;
}

const commitTx = db.transaction((reservationId) => {
  const reservation = db
    .prepare(
      `
    SELECT user_id, usage_date, count FROM image_reservations WHERE id = ?  
  `,
    )
    .get(reservationId);

  if (!reservation) return false;

  db.prepare(
    `
    INSERT INTO image_usage(user_id, usage_date, count) VALUES (?, ?, ?) ON CONFLICT(user_id, usage_date) DO UPDATE SET count = count + excluded.count
  `,
  ).run(reservation.user_id, reservation.usage_date, reservation.count);

  db.prepare(
    `
    DELETE FROM image_reservations WHERE id = ?
  `,
  ).run(reservationId);

  return true;
});

export function commitImageQuota(reservationId) {
  const result = commitTx(reservationId);

  console.log("SQLite commit result: ", result);
  console.log("Database file: ", resolve(currentDir, "./database.db"));

  return result;
}

export function releaseImageQuota(reservationId) {
  db.prepare(
    `
    DELETE FROM image_reservations WHERE id = ?  
  `,
  ).run(reservationId);
}

export function getImageQuotaStatus(userId, date) {
  cleanupExpiredReservations();

  const usage = db
    .prepare(
      `
    SELECT count FROM image_usage WHERE user_id = ? AND usage_date = ?  
  `,
    )
    .get(userId, date);

  const pending = db
    .prepare(
      `
    SELECT COALESCE(SUM(count), 0) AS count FROM image_reservations WHERE user_id = ? AND usage_date = ?  
  `,
    )
    .get(userId, date);

  return {
    used: usage?.count ?? 0,
    reserved: pending.count,
  };
}

export function getUserModelPersonality(userId) {
  const row = db
    .prepare(
      `
    SELECT style, verbosity FROM user_model_personalities WHERE user_id = ?
  `,
    )
    .get(userId);

  return row ?? { ...DEFAULT_MODEL_PERSONALITY };
}

export function setUserModelPersonality(userId, style, verbosity) {
  return db
    .prepare(
      `
    INSERT INTO user_model_personalities (
      user_id, style, verbosity, updated_at
    ) VALUES (?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET style = excluded.style, verbosity = excluded.verbosity, updated_at = excluded.updated_at
  `,
    )
    .run(userId, style, verbosity, Date.now()).changes;
}

export function resetUserModelPersonality(userId) {
  return db
    .prepare(
      `
    DELETE FROM user_model_personalities WHERE user_id = ?  
  `,
    )
    .run(userId).changes;
}

export function getCachedSummary(cacheKey) {
  const now = Date.now();

  const cached = db
    .prepare(
      `
    SELECT summary FROM summary_cache WHERE cache_key = ? AND expires_at > ?  
  `,
    )
    .get(cacheKey, now);

  return cached?.summary ?? null;
}

export function setCachedSummary(cacheKey, summary) {
  const now = Date.now();
  const expiresAt = now + SUMMARY_CACHE_TTL_MS;

  const saveSummary = db.transaction(() => {
    db.prepare(
      `
      DELETE FROM summary_cache WHERE expires_at <= ?  
    `,
    ).run(now);

    db.prepare(
      `
      INSERT INTO summary_cache (cache_key, summary, created_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (cache_key) DO UPDATE SET summary = excluded.summary,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at  
    `,
    ).run(cacheKey, summary, now, expiresAt);

    db.prepare(
      `
      DELETE FROM summary_cache WHERE cache_key IN (SELECT cache_key FROM summary_cache ORDER BY created_at DESC LIMIT -1 OFFSET ?)  
    `,
    ).run(SUMMARY_CACHE_MAX_ENTRIES);
  });

  saveSummary();
}

const toggleAvatarLikeTx = db.transaction((targetId, likerId) => {
  const removed = db
    .prepare(
      `
        DELETE FROM user_avatar_likes WHERE target_id = ? AND liker_id = ?
      `,
    )
    .run(targetId, likerId).changes;

  if (!removed) {
    db.prepare(
      `
        INSERT INTO user_avatar_likes (target_id, liker_id, created_at) VALUES (?, ?, ?)
      `,
    ).run(targetId, likerId, Date.now());
  }

  const { count } = db
    .prepare(
      `
        SELECT COUNT(*) AS count FROM user_avatar_likes WHERE target_id = ?
      `,
    )
    .get(targetId);

  return { liked: !removed, count };
});

export function toggleAvatarLike(targetId, likerId) {
  return toggleAvatarLikeTx(targetId, likerId);
}

export function getAvatarLikeCount(targetId) {
  return db
    .prepare(
      `
        SELECT COUNT(*) AS count FROM user_avatar_likes WHERE target_id = ?
      `,
    )
    .get(targetId).count;
}

const addAvatarCommentTx = db.transaction((targetId, authorId, content) => {
  db.prepare(
    `
      INSERT INTO user_avatar_comments (target_id, author_id, content, created_at) VALUES (?, ?, ?, ?)
    `,
  ).run(targetId, authorId, content, Date.now());

  db.prepare(
    `
      DELETE FROM user_avatar_comments WHERE target_id = ? AND id NOT IN (SELECT id FROM user_avatar_comments WHERE target_id = ? ORDER BY id DESC LIMIT ?)
    `,
  ).run(targetId, targetId, MAX_COMMENTS_PER_AVATAR);
});

export function addAvatarComment(targetId, authorId, content) {
  addAvatarCommentTx(targetId, authorId, content);
}

export function getAvatarComments(targetId, limit = 5) {
  return db
    .prepare(
      `
      SELECT author_id, content, created_at FROM user_avatar_comments WHERE target_id = ? ORDER BY id DESC LIMIT ?
    `,
    )
    .all(targetId, limit);
}

export function getAvatarCommentCount(targetId) {
  return db
    .prepare(
      `
      SELECT COUNT(*) AS count FROM user_avatar_comments WHERE target_id = ?
    `,
    )
    .get(targetId).count;
}

export function getAvatarCommentsEnabled(userId) {
  const row = db
    .prepare(
      `
        SELECT comments_enabled FROM avatar_settings WHERE user_id = ?
      `,
    )
    .get(userId);

  return row?.comments_enabled === 1;
}

export function setAvatarCommentsEnabled(userId, enabled) {
  return db
    .prepare(
      `
        INSERT INTO avatar_settings (user_id, comments_enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET comments_enabled = excluded.comments_enabled, updated_at = excluded.updated_at
      `,
    )
    .run(userId, enabled ? 1 : 0, Date.now()).changes;
}
    
export function getWebSearchEnabled(userId) {
    const row = db
    	.prepare(`SELECT enabled FROM user_web_search WHERE user_id = ?`)
    	.get(userId);
    
    return row?.enabled === 1;
}
    
export function setWebSearchEnabled(userId, enabled) {
   return db
    .prepare(
      `
        INSERT INTO user_web_search (user_id, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
      `,
    )
    .run(userId, enabled ? 1 : 0, Date.now()).changes;
}
    
const saveQuizResultsTx = db.transaction((guildId, mode, format, rows) => {
  const insert = db.prepare(`
    INSERT INTO quiz_results (guild_id, user_id, points, correct, won, mode, format, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const now = Date.now();
  for (const row of rows) {
    insert.run(
      guildId,
      row.userId,
      row.points,
      row.correct,
      row.won ? 1 : 0,
      mode,
      format,
      now,
    );
  }
});

export function saveQuizResults(guildId, mode, format, rows) {
  saveQuizResultsTx(guildId, mode, format, rows);
}

export function getQuizLeaderboard(guildId, since, limit = 10) {
  return db
    .prepare(
      `
        SELECT user_id, SUM(points) AS points, SUM(correct) AS correct, SUM(won) AS wins, COUNT(*) AS games FROM quiz_results WHERE guild_id = ? AND created_at >= ? GROUP BY user_id ORDER BY points DESC, wins DESC, games ASC LIMIT ?
      `,
    )
    .all(guildId, since, limit);
}

export function getQuizUserStats(guildId, userId, since) {
  const stats = db
    .prepare(
      `
        SELECT COALESCE(SUM(points), 0) AS points, COALESCE(SUM(correct), 0) AS correct, COALESCE(SUM(won), 0) AS wins, COUNT(*) AS games FROM quiz_results WHERE guild_id = ? AND user_id = ? AND created_at >= ?
      `,
    )
    .get(guildId, userId, since);

  if (stats.games === 0) return { ...stats, rank: null };

  const { ahead } = db
    .prepare(
      `
        SELECT COUNT(*) AS ahead FROM (
          SELECT user_id, SUM(points) AS total FROM quiz_results WHERE guild_id = ? AND created_at >= ? GROUP BY user_id HAVING total > ?
        )
      `,
    )
    .get(guildId, since, stats.points);

  return { ...stats, rank: ahead + 1 };
}

export function deleteQuizResultsForUser(userId) {
  return db.prepare(`DELETE FROM quiz_results WHERE user_id = ?`).run(userId)
    .changes;
}