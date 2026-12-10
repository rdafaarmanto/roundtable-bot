import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "./redis.js";

const USER_COOLDOWN_MS = 5_000;

const globalLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(14, "60 s"),
    prefix: "rl:global"
});

export const checkCooldown = async (userId, scope = "chat", ms = USER_COOLDOWN_MS) => {
    try {
        const ok = await redis.set(`cooldown:${scope}:${userId}`, 1, {
            nx: true,
            px: ms
        });
        return ok === "OK";
    } catch (error) {
        console.error(`Redis cooldown error: ${error.message}`);
        return true;
    }
};

export const checkGlobalLimit = async () => {
    try {
        const { success } = await globalLimiter.limit("all");
        return success;
    } catch (error) {
        console.error(`Redis global limit error: ${error.message}`);
        return true;
    }
}