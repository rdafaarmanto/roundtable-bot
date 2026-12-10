import { ai } from "./gemini.js";

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 800;
const MAX_DELAY_MS = 6_000;

const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || null;

const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export const getStatus = (error) => {
  const direct = error?.status ?? error?.code ?? error?.response?.status;

  if (Number.isInteger(direct)) return direct;

  const message = String(error?.message ?? "");
  const code = message.match(/"code"\s*:\s*(\d{3})/);

  if (code) return Number(code[1]);

  if (/UNAVAILABLE|overloaded|high demand|high load/i.test(message)) return 503;
  if (/RESOURCE_EXHAUSTED/i.test(message)) return 429;

  return null;
};

export const describeAiError = (error) => {
  const status = getStatus(error);

  if (RETRYABLE_STATUS.has(status))
    return "Server AI sedang sibuk. Coba beberapa saat lagi.";

  if (status === 429)
    return "Batas permintaan AI sedang tercapai. Coba lagi dalam beberapa detik.";

  return null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const delayFor = (attempt) => {
  const exponential = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);

  return Math.round(exponential / 2 + Math.random() * (exponential / 2));
};

export const generateContent = async (
  request,
  { retries = MAX_RETRIES, fallbackModel = FALLBACK_MODEL } = {},
) => {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await ai.models.generateContent(request);
    } catch (error) {
      lastError = error;

      if (!RETRYABLE_STATUS.has(getStatus(error))) throw error;

      console.warn(
        `[gemini] status ${getStatus(error)}, percobaan ${attempt + 1}/${retries + 1}.`,
      );

      if (attempt < retries) await sleep(delayFor(attempt));
    }
  }

  if (fallbackModel && fallbackModel !== request.model) {
    try {
      console.warn(`
        [gemini] mencoba model cadangan: ${fallbackModel};
      `);

      return await ai.models.generateContent({
        ...request,
        model: fallbackModel,
      });
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
};
