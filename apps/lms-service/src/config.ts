// Settings read from the environment. Importing this module fails fast, at startup,
// when a secret is missing: the service must never run on a default or guessable value.

const required = (name: string, minLength = 1): string => {
    const value = process.env[name];
    if (!value || value.length < minLength) {
        throw new Error(
            minLength > 1
                ? `Environment variable ${name} must be set (at least ${minLength} characters)`
                : `Environment variable ${name} must be set`
        );
    }
    return value;
};

const positiveInt = (name: string, fallback: number): number => {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
};

/** Signs the API's own JWTs. */
export const JWT_SECRET = required('JWT_SECRET', 32);

/**
 * Encrypts the per-video AES keys before they are stored in the database.
 * Losing or changing it makes every stored key unreadable (the videos would need re-transcoding).
 */
export const VIDEO_KEY_SECRET = required('VIDEO_KEY_SECRET', 32);

/** Google accounts that are admins. This list is the source of truth, applied at every sign-in. */
export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean);

/**
 * How many reverse proxies sit in front of this service (nginx = 1, Cloudflare + nginx = 2).
 * Only that many X-Forwarded-For hops are believed when working out the client IP.
 */
export const TRUST_PROXY_HOPS = Number.isInteger(Number(process.env.TRUST_PROXY_HOPS))
    ? Math.max(0, Number(process.env.TRUST_PROXY_HOPS))
    : 1;

/** Lifetime of a signed playlist URL. The player asks for a new one before it runs out. */
export const SIGNED_URL_TTL_SECONDS = positiveInt('SIGNED_URL_TTL_SECONDS', 600);

/**
 * Also tie signed URLs to the viewer's IPv4 address. Off by default: it only works when
 * the CloudFront distribution has IPv6 turned off and viewers reach the API and
 * CloudFront from the same address.
 */
export const SIGNED_URL_BIND_IP = process.env.SIGNED_URL_BIND_IP === 'true';

/** Internal URL of apps/ai-service (Docker: http://ai-service:5003, local dev: http://localhost:5003). */
export const AI_SERVICE_URL = (process.env.AI_SERVICE_URL || 'http://localhost:5003').replace(/\/+$/, '');
