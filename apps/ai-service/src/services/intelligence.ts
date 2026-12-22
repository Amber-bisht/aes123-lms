import { formatTimestamp } from '../config';
import { cleanModelText, getNvidiaClient, getNvidiaModel, TranscriptSegmentInput } from './providers';

export interface GeneratedChapter {
    title: string;
    startSec: number;
    endSec: number;
    summary: string;
}

export interface VideoIntelligenceResult {
    summary: string;
    chapters: GeneratedChapter[];
}

export interface SemanticChunkInput {
    startSec: number;
    endSec: number;
    text: string;
}

/**
 * Merges fine-grained ASR segments into overlapping ~45-second semantic windows
 * for high-recall vector retrieval with grounded start/end timestamps.
 */
export function buildSemanticChunks(
    segments: TranscriptSegmentInput[],
    targetWindowSec = 45,
    overlapSec = 10
): SemanticChunkInput[] {
    if (segments.length === 0) return [];

    const chunks: SemanticChunkInput[] = [];
    let i = 0;

    while (i < segments.length) {
        const startSec = segments[i].startSec;
        let endSec = segments[i].endSec;
        const texts: string[] = [];
        let j = i;

        while (j < segments.length) {
            const seg = segments[j];
            if (texts.length > 0 && seg.endSec - startSec > targetWindowSec) {
                break;
            }
            texts.push(seg.text);
            endSec = Math.max(endSec, seg.endSec);
            j++;
        }

        const text = texts.join(' ').replace(/\s+/g, ' ').trim();
        if (text) {
            chunks.push({ startSec, endSec, text });
        }

        if (j >= segments.length) break;

        // Step back so the next chunk overlaps by ~overlapSec
        const nextStartFloor = Math.max(startSec + 1, endSec - overlapSec);
        let nextIndex = j;
        while (nextIndex > i + 1 && segments[nextIndex - 1].startSec >= nextStartFloor) {
            nextIndex--;
        }
        i = nextIndex;
    }

    return chunks;
}

const formatTranscriptForPrompt = (segments: TranscriptSegmentInput[], maxChars = 48_000): string => {
    const lines = segments.map(s => `[${Math.floor(s.startSec)}s | ${formatTimestamp(s.startSec)}] ${s.text}`);
    const full = lines.join('\n');
    if (full.length <= maxChars) return full;

    // Uniformly sample lines across the whole video so long lectures stay bounded
    const step = Math.ceil(lines.length / Math.floor(lines.length * (maxChars / full.length)));
    return lines.filter((_, idx) => idx % step === 0).join('\n');
};

const extractJsonObject = (raw: string): Record<string, unknown> => {
    const cleaned = cleanModelText(raw)
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace <= firstBrace) {
        throw new Error('Model response did not contain a JSON object');
    }

    return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
};

/**
 * Uses NVIDIA NIM to synthesize a concise markdown summary and timestamped chapters.
 */
export async function generateSummaryAndChapters(
    videoTitle: string,
    segments: TranscriptSegmentInput[]
): Promise<VideoIntelligenceResult> {
    if (segments.length === 0) {
        return {
            summary: 'No spoken audio was detected in this video.',
            chapters: []
        };
    }

    const totalDuration = segments[segments.length - 1].endSec;
    const transcriptText = formatTranscriptForPrompt(segments);

    const client = getNvidiaClient();
    const completion = await client.chat.completions.create({
        model: getNvidiaModel(),
        temperature: 0.2,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
        ...({ chat_template_kwargs: { enable_thinking: false } } as Record<string, unknown>),
        messages: [
            {
                role: 'system',
                content:
                    'You are a video intelligence assistant for an educational LMS. Return ONLY valid JSON with no markdown fences or extra commentary.'
            },
            {
                role: 'user',
                content: `Analyze this timestamped video transcript and produce:
1. "summary": A concise 2-4 sentence overview followed by 3-5 bullet takeaways in plain Markdown.
2. "chapters": 3 to 8 logical chapters covering the full video (0 to ${Math.ceil(totalDuration)} seconds). Each chapter must have:
   - "title": short descriptive heading (3-7 words)
   - "startSec": integer start time in seconds
   - "endSec": integer end time in seconds
   - "summary": 1-2 sentence summary of that section

Video title: ${videoTitle}
Total duration: ${Math.ceil(totalDuration)}s

Transcript:
${transcriptText}

Return JSON strictly in this shape:
{
  "summary": "...",
  "chapters": [
    { "title": "...", "startSec": 0, "endSec": 120, "summary": "..." }
  ]
}`
            }
        ]
    });

    const content = completion.choices[0]?.message?.content ?? '';
    const parsed = extractJsonObject(content);

    const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Summary unavailable.';

    const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
    const chapters: GeneratedChapter[] = rawChapters
        .map((ch): GeneratedChapter | null => {
            if (!ch || typeof ch !== 'object') return null;
            const item = ch as Record<string, unknown>;
            const title = typeof item.title === 'string' ? item.title.trim() : '';
            const startSec = Math.max(0, Math.min(totalDuration, Number(item.startSec) || 0));
            const rawEnd = Number(item.endSec);
            const endSec = Math.max(startSec + 1, Math.min(totalDuration, Number.isFinite(rawEnd) ? rawEnd : totalDuration));
            const chSummary = typeof item.summary === 'string' ? item.summary.trim() : '';
            if (!title) return null;
            return { title, startSec, endSec, summary: chSummary };
        })
        .filter((ch): ch is GeneratedChapter => ch !== null)
        .sort((a, b) => a.startSec - b.startSec);

    return { summary, chapters };
}
