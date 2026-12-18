import fs from 'fs';
import OpenAI from 'openai';
import {
    GROQ_API_KEY,
    GROQ_ASR_MODEL,
    NVIDIA_API_KEY,
    NVIDIA_BASE_URL,
    NVIDIA_MODEL,
    OPENAI_API_KEY,
    OPENAI_EMBEDDING_MODEL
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

let groqInstance: OpenAI | null = null;
let openaiInstance: OpenAI | null = null;
let nvidiaInstance: OpenAI | null = null;

export const getGroqClient = (): OpenAI => {
    if (!groqInstance) {
        groqInstance = new OpenAI({
            apiKey: requireKey(GROQ_API_KEY, 'GROQ_API_KEY'),
            baseURL: 'https://api.groq.com/openai/v1'
        });
    }
    return groqInstance;
};

export const getOpenAIClient = (): OpenAI => {
    if (!openaiInstance) {
        openaiInstance = new OpenAI({
            apiKey: requireKey(OPENAI_API_KEY, 'OPENAI_API_KEY')
        });
    }
    return openaiInstance;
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
 * and returns segment-level timestamps.
 */
export async function transcribeAudioFile(filePath: string, offsetSec = 0): Promise<TranscriptSegmentInput[]> {
    const client = getGroqClient();

    const response = await client.audio.transcriptions.create({
        file: fs.createReadStream(filePath),
        model: GROQ_ASR_MODEL,
        response_format: 'verbose_json',
        timestamp_granularities: ['segment']
    });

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

/**
 * Generates 1536-dimensional embeddings using OpenAI `text-embedding-3-small`.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const client = getOpenAIClient();
    const embeddings: number[][] = [];
    const batchSize = 64;

    for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize);
        const result = await client.embeddings.create({
            model: OPENAI_EMBEDDING_MODEL,
            input: batch
        });
        for (const item of result.data) {
            embeddings.push(item.embedding);
        }
    }

    return embeddings;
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
