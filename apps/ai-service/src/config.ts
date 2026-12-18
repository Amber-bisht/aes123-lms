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

export const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
export const GROQ_ASR_MODEL = process.env.GROQ_ASR_MODEL || 'whisper-large-v3-turbo';

export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
export const OPENAI_EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';

export const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY || '';
export const NVIDIA_BASE_URL = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
export const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct';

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
