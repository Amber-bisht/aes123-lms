import fs from 'fs';
import OpenAI from 'openai';
import {
    EMBEDDING_DIMENSIONS,
    GEMINI_API_KEY,
    GEMINI_EMBEDDING_MODEL,
    GROQ_API_KEYS,
    GROQ_ASR_MODEL,
    JINA_API_KEY,
    JINA_EMBEDDING_MODEL,
    NVIDIA_API_KEY,
    NVIDIA_BASE_URL,
    NVIDIA_MODEL
} from '../config';

export interface TranscriptSegmentInput {
    startSec: number;
    endSec: number;
    text: string;
}

const requireKey = (value: string, envName: string): string => {
    if (!value) {
        throw new Error(`${envName} is not configured`);
    }
    return value;
};

let groqClients: OpenAI[] | null = null;
let groqRoundRobinIndex = 0;
let nvidiaInstance: OpenAI | null = null;

export const getGroqClient = (): OpenAI => {
    if (!groqClients) {
        if (GROQ_API_KEYS.length === 0) {
            throw new Error('GROQ_API_KEY (or GROQ_API_KEYS) is not configured');
        }
        groqClients = GROQ_API_KEYS.map(
            apiKey =>
                new OpenAI({
                    apiKey,
                    baseURL: 'https://api.groq.com/openai/v1'
                })
        );
    }
    const client = groqClients[groqRoundRobinIndex % groqClients.length];
    groqRoundRobinIndex = (groqRoundRobinIndex + 1) % groqClients.length;
    return client;
};

export const getNvidiaClient = (): OpenAI => {
    if (!nvidiaInstance) {
        nvidiaInstance = new OpenAI({
            apiKey: requireKey(NVIDIA_API_KEY, 'NVIDIA_API_KEY'),
            baseURL: NVIDIA_BASE_URL
        });
    }
    return nvidiaInstance;
};

/**
 * Transcribes one audio file using Groq Whisper (`whisper-large-v3-turbo`)
 * with round-robin rotation across configured Groq API keys (and automatic failover on 429),
 * returning segment-level timestamps.
 */
export async function transcribeAudioFile(filePath: string, offsetSec = 0): Promise<TranscriptSegmentInput[]> {
    const firstClient = getGroqClient();
    const totalKeys = Math.max(1, GROQ_API_KEYS.length);
    let response: Awaited<ReturnType<OpenAI['audio']['transcriptions']['create']>> | undefined;
    let lastError: unknown;

    for (let attempt = 0; attempt < totalKeys; attempt++) {
        const client = attempt === 0 ? firstClient : getGroqClient();
        try {
            response = await client.audio.transcriptions.create({
                file: fs.createReadStream(filePath),
                model: GROQ_ASR_MODEL,
                response_format: 'verbose_json',
                timestamp_granularities: ['segment']
            });
            break;
        } catch (error: unknown) {
            lastError = error;
            const status = (error as { status?: number })?.status;
            // Rotate to the next key on rate-limit / quota / transient server errors
            if (attempt + 1 < totalKeys && (status === 429 || status === 401 || (status && status >= 500))) {
                continue;
            }
            throw error;
        }
    }

    if (!response) {
        throw lastError ?? new Error('Groq transcription failed');
    }

    const raw = response as unknown as {
        text?: string;
        segments?: Array<{ start?: number; end?: number; text?: string }>;
    };

    if (Array.isArray(raw.segments) && raw.segments.length > 0) {
        return raw.segments
            .map(seg => ({
                startSec: Number(((seg.start ?? 0) + offsetSec).toFixed(2)),
                endSec: Number(((seg.end ?? seg.start ?? 0) + offsetSec).toFixed(2)),
                text: (seg.text ?? '').trim()
            }))
            .filter(seg => seg.text.length > 0);
    }

    const fallbackText = (raw.text ?? '').trim();
    if (!fallbackText) return [];
    return [{ startSec: offsetSec, endSec: offsetSec + 10, text: fallbackText }];
}

export type EmbeddingTask = 'passage' | 'query';

/**
 * Generates 1024-dimensional embeddings using Jina AI (preferred, 10M free tokens),
 * with automatic fallback to Google Gemini if JINA_API_KEY is not set or fails.
 */
export async function embedTexts(texts: string[], task: EmbeddingTask = 'query'): Promise<number[][]> {
    if (texts.length === 0) return [];

    if (JINA_API_KEY) {
        try {
            const embeddings: number[][] = [];
            const batchSize = 64;
            const jinaTask = task === 'passage' ? 'retrieval.passage' : 'retrieval.query';

            for (let i = 0; i < texts.length; i += batchSize) {
                const batch = texts.slice(i, i + batchSize);
                const res = await fetch('https://api.jina.ai/v1/embeddings', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${JINA_API_KEY}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        model: JINA_EMBEDDING_MODEL,
                        task: jinaTask,
                        dimensions: EMBEDDING_DIMENSIONS,
                        input: batch
                    }),
                    signal: AbortSignal.timeout(30_000)
                });

                if (!res.ok) {
                    throw new Error(`Jina embeddings error (${res.status}): ${await res.text()}`);
                }

                const json = (await res.json()) as { data?: Array<{ embedding: number[] }> };
                for (const item of json.data ?? []) {
                    embeddings.push(item.embedding);
                }
            }
            return embeddings;
        } catch (error) {
            if (!GEMINI_API_KEY) throw error;
            console.warn('Jina embeddings failed, falling back to Gemini:', error instanceof Error ? error.message : error);
        }
    }

    if (GEMINI_API_KEY) {
        const embeddings: number[][] = [];
        const batchSize = 50;
        const geminiTask = task === 'passage' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY';
        const modelPath = `models/${GEMINI_EMBEDDING_MODEL}`;

        for (let i = 0; i < texts.length; i += batchSize) {
            const batch = texts.slice(i, i + batchSize);
            const res = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/${modelPath}:batchEmbedContents?key=${encodeURIComponent(GEMINI_API_KEY)}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        requests: batch.map(text => ({
                            model: modelPath,
                            content: { parts: [{ text }] },
                            taskType: geminiTask,
                            outputDimensionality: EMBEDDING_DIMENSIONS
                        }))
                    }),
                    signal: AbortSignal.timeout(30_000)
                }
            );

            if (!res.ok) {
                throw new Error(`Gemini embeddings error (${res.status}): ${await res.text()}`);
            }

            const json = (await res.json()) as { embeddings?: Array<{ values: number[] }> };
            for (const item of json.embeddings ?? []) {
                embeddings.push(item.values);
            }
        }
        return embeddings;
    }

    throw new Error('No embedding API key configured. Set JINA_API_KEY or GEMINI_API_KEY.');
}

/**
 * Strips optional <think>...</think> reasoning tags emitted by some reasoning models.
 */
export const cleanModelText = (text: string): string =>
    text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

export const getNvidiaModel = (): string => {
    if (!NVIDIA_MODEL) {
        throw new Error('NVIDIA_MODEL is not configured');
    }
    return NVIDIA_MODEL;
};
