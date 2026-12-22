import { formatTimestamp } from '../config';
import { prisma } from '../db';
import { cleanModelText, embedTexts, getNvidiaClient, getNvidiaModel } from './providers';
import { searchSimilarChunks } from './vectorStore';

export interface TimestampCitation {
    videoId: string;
    videoSlug: string | null;
    videoTitle: string;
    startSec: number;
    endSec: number;
    timestamp: string;
    quote: string;
    score?: number;
}

export interface ChatTurn {
    role: 'user' | 'assistant';
    content: string;
}

/**
 * Single-video RAG Q&A grounded strictly in pgvector-retrieved transcript chunks,
 * returning an answer with clickable timestamp citations.
 */
export async function answerVideoQuestion(params: {
    videoId: string;
    question: string;
    includeUnpublished?: boolean;
    history?: ChatTurn[];
}): Promise<{ answer: string; citations: TimestampCitation[] }> {
    const { videoId, question, includeUnpublished = false, history = [] } = params;

    const video = await prisma.video.findFirst({
        where: {
            OR: [{ id: videoId }, { slug: videoId }],
            status: 'READY',
            ...(includeUnpublished ? {} : { published: true })
        },
        select: { id: true, slug: true, title: true, summary: true, aiStatus: true }
    });

    if (!video) {
        throw new Error('Video not found');
    }

    const [queryEmbedding] = await embedTexts([question], 'query');
    const hits = await searchSimilarChunks({
        queryEmbedding,
        videoId: video.id,
        includeUnpublished,
        limit: 6
    });

    if (hits.length === 0) {
        return {
            answer:
                video.aiStatus !== 'READY'
                    ? 'AI indexing for this video is not ready yet. Please try again once processing finishes.'
                    : 'I could not find relevant transcript segments for that question in this video.',
            citations: []
        };
    }

    const contextBlock = hits
        .map(
            (h, idx) =>
                `[Source ${idx + 1} | ${formatTimestamp(h.startSec)} - ${formatTimestamp(h.endSec)}]\n${h.text}`
        )
        .join('\n\n');

    const recentHistory = history
        .slice(-6)
        .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));

    const client = getNvidiaClient();
    const completion = await client.chat.completions.create({
        model: getNvidiaModel(),
        temperature: 0.2,
        max_tokens: 2500,
        ...({ chat_template_kwargs: { enable_thinking: false } } as Record<string, unknown>),
        messages: [
            {
                role: 'system',
                content: `You are an AI study assistant for the video "${video.title}".
Answer the user's question using ONLY the provided transcript excerpts.
Always cite specific timestamps inline using [MM:SS] format matching the sources.
If the transcript excerpts do not contain the answer, say so clearly without inventing facts.`
            },
            ...recentHistory,
            {
                role: 'user',
                content: `Transcript excerpts:\n${contextBlock}\n\nQuestion: ${question}`
            }
        ]
    });

    const answer = cleanModelText(completion.choices[0]?.message?.content ?? '') || 'Unable to generate an answer.';

    // Prioritize chunks whose timestamp appears in the answer; otherwise return top 3 retrieved hits
    const citedHits = hits.filter(h => answer.includes(formatTimestamp(h.startSec)));
    const selected = (citedHits.length > 0 ? citedHits : hits.slice(0, 3)).map(h => ({
        videoId: h.videoId,
        videoSlug: h.videoSlug,
        videoTitle: h.videoTitle,
        startSec: h.startSec,
        endSec: h.endSec,
        timestamp: formatTimestamp(h.startSec),
        quote: h.text.slice(0, 220),
        score: Number(h.score.toFixed(3))
    }));

    return { answer, citations: selected };
}
