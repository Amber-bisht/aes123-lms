
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { AuthRequest } from './auth';

// Request-rate limits, kept in memory (one API instance). They cap abuse and accidents;
// the playback limits that raise security flags live in services/playback.ts.

const tooMany = { error: 'Too many requests. Please try again later.' };

const common = {
    standardHeaders: 'draft-7' as const,
    legacyHeaders: false,
    message: tooMany
};

// Signed-in routes are counted per account, everything else per client IP
const byAccount = (req: AuthRequest) => req.user?.id ?? ipKeyGenerator(req.ip ?? '');

/** Everything under /api, per IP. */
export const apiLimit = rateLimit({ ...common, windowMs: 60_000, limit: 240 });

/** Sign-in attempts, per IP. */
export const signInLimit = rateLimit({ ...common, windowMs: 15 * 60_000, limit: 30 });

/** Signed playlist URLs (first request plus the player's refreshes), per account. */
export const playLimit = rateLimit({ ...common, windowMs: 60 * 60_000, limit: 300, keyGenerator: byAccount });

/** Key handshakes, per account. A coarse cap in front of the per-video limits. */
export const handshakeLimit = rateLimit({ ...common, windowMs: 60 * 60_000, limit: 120, keyGenerator: byAccount });
