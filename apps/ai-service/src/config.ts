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

export const PORT = positiveInt('PORT', 5003);

/** Shared with lms-service so Bearer JWTs validate seamlessly across microservices. */
export const JWT_SECRET = required('JWT_SECRET', 32);

/** Shared internal secret for lms-service -> ai-service webhook triggers. */
export const INTERNAL_WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || JWT_SECRET;

export const GROQ_API_KEYS = (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || '')
    .split(',')
    .map(k => k.trim())
    .filter(Boolean);
export const GROQ_ASR_MODEL = process.env.GROQ_ASR_MODEL || 'whisper-large-v3-turbo';

export const JINA_API_KEY = process.env.JINA_API_KEY || '';
export const JINA_EMBEDDING_MODEL = process.env.JINA_EMBEDDING_MODEL || 'jina-embeddings-v3';

export const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
export const GEMINI_EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';

export const EMBEDDING_DIMENSIONS = 1024;

export const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY || '';
export const NVIDIA_BASE_URL = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
export const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';

export const AI_POLL_INTERVAL_MS = positiveInt('AI_POLL_INTERVAL_MS', 5000);
export const AI_STALE_LOCK_MINUTES = positiveInt('AI_STALE_LOCK_MINUTES', 15);

export const formatTimestamp = (seconds: number): string => {
    const safe = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) {
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};
