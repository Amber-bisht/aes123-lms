import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import { formatTimestamp } from '../config';
import { prisma } from '../db';
import { cleanModelText, embedTexts, getNvidiaClient, getNvidiaModel } from './providers';
import { ChatTurn, TimestampCitation } from './rag';
import { searchSimilarChunks } from './vectorStore';

export interface AgentStep {
    tool: string;
    detail: string;
}

const AGENT_TOOLS: ChatCompletionTool[] = [
    {
        type: 'function',
        function: {
            name: 'list_videos',
            description: 'List available videos with their IDs, titles, and AI summaries.',
            parameters: {
                type: 'object',
                properties: {},
                additionalProperties: false
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'search_transcripts',
            description:
                'Run semantic vector search across video transcripts. Returns timestamped excerpts and video IDs.',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Semantic search query' },
                    videoId: { type: 'string', description: 'Optional video UUID to restrict search' },
                    limit: { type: 'number', description: 'Number of chunks to retrieve (1-10)' }
                },
                required: ['query'],
                additionalProperties: false
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'get_video_chapters',
            description: 'Fetch timestamped chapters and summary for a specific video.',
            parameters: {
                type: 'object',
                properties: {
                    videoId: { type: 'string', description: 'Video UUID' }
                },
                required: ['videoId'],
                additionalProperties: false
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'get_transcript_window',
            description: 'Fetch detailed transcript lines between startSec and endSec for a specific video.',
            parameters: {
                type: 'object',
                properties: {
                    videoId: { type: 'string', description: 'Video UUID' },
                    startSec: { type: 'number', description: 'Window start in seconds' },
                    endSec: { type: 'number', description: 'Window end in seconds' }
                },
                required: ['videoId', 'startSec', 'endSec'],
                additionalProperties: false
            }
        }
    }
];

/**
 * Multi-step AI agent workflow for contextual video retrieval across the library (or scoped to a video).
 * Uses OpenAI-compatible tool calling on NVIDIA NIM with an automatic retrieval fallback if a model
 * does not support native function calling.
 */
export async function runVideoAgent(params: {
    question: string;
    videoId?: string;
    includeUnpublished?: boolean;
    history?: ChatTurn[];
}): Promise<{ answer: string; citations: TimestampCitation[]; steps: AgentStep[] }> {
    const { question, videoId, includeUnpublished = false, history = [] } = params;
    const steps: AgentStep[] = [];
    const collectedCitations = new Map<string, TimestampCitation>();

    const recordCitation = (c: TimestampCitation) => {
        const key = `${c.videoId}:${Math.floor(c.startSec)}`;
        const existing = collectedCitations.get(key);
        if (!existing || (c.score ?? 0) > (existing.score ?? 0)) {
            collectedCitations.set(key, c);
        }
    };

    const executeTool = async (name: string, rawArgs: string): Promise<string> => {
        let args: Record<string, unknown> = {};
        try {
            args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
        } catch {
            args = {};
        }

        if (name === 'list_videos') {
            steps.push({ tool: 'list_videos', detail: 'Listed indexed library videos' });
            const videos = await prisma.video.findMany({
                where: { status: 'READY', ...(includeUnpublished ? {} : { published: true }) },
                select: { id: true, title: true, summary: true, aiStatus: true },
                orderBy: { createdAt: 'desc' },
                take: 25
            });
            return JSON.stringify(videos);
        }

        if (name === 'search_transcripts') {
            const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : question;
            const targetVideoId = typeof args.videoId === 'string' ? args.videoId : videoId;
            const limit = Math.min(Math.max(Number(args.limit) || 6, 1), 10);
            steps.push({ tool: 'search_transcripts', detail: `"${query}"` });

            const [queryEmbedding] = await embedTexts([query], 'query');
            const hits = await searchSimilarChunks({
                queryEmbedding,
                videoId: targetVideoId,
                includeUnpublished,
                limit
            });

            for (const h of hits) {
                recordCitation({
                    videoId: h.videoId,
                    videoSlug: h.videoSlug,
                    videoTitle: h.videoTitle,
                    startSec: h.startSec,
                    endSec: h.endSec,
                    timestamp: formatTimestamp(h.startSec),
                    quote: h.text.slice(0, 220),
                    score: Number(h.score.toFixed(3))
                });
            }

            return JSON.stringify(
                hits.map(h => ({
                    videoId: h.videoId,
                    videoTitle: h.videoTitle,
                    startSec: h.startSec,
                    endSec: h.endSec,
                    timestamp: formatTimestamp(h.startSec),
                    score: Number(h.score.toFixed(3)),
                    text: h.text
                }))
            );
        }

        if (name === 'get_video_chapters') {
            const targetVideoId = typeof args.videoId === 'string' ? args.videoId : videoId;
            if (!targetVideoId) return JSON.stringify({ error: 'videoId is required' });
            steps.push({ tool: 'get_video_chapters', detail: targetVideoId });

            const video = await prisma.video.findFirst({
                where: {
                    id: targetVideoId,
                    status: 'READY',
                    ...(includeUnpublished ? {} : { published: true })
                },
                select: {
                    id: true,
                    title: true,
                    summary: true,
                    chapters: {
                        orderBy: { startSec: 'asc' },
                        select: { title: true, startSec: true, endSec: true, summary: true }
                    }
                }
            });
            return JSON.stringify(video ?? { error: 'Video not found' });
        }

        if (name === 'get_transcript_window') {
            const targetVideoId = typeof args.videoId === 'string' ? args.videoId : videoId;
            const startSec = Math.max(0, Number(args.startSec) || 0);
            const endSec = Math.max(startSec + 10, Number(args.endSec) || startSec + 90);
            if (!targetVideoId) return JSON.stringify({ error: 'videoId is required' });
            steps.push({
                tool: 'get_transcript_window',
                detail: `${formatTimestamp(startSec)}–${formatTimestamp(endSec)}`
            });

            const video = await prisma.video.findFirst({
                where: {
                    id: targetVideoId,
                    status: 'READY',
                    ...(includeUnpublished ? {} : { published: true })
                },
                select: { id: true, slug: true, title: true }
            });
            if (!video) return JSON.stringify({ error: 'Video not found' });

            const segs = await prisma.transcriptSegment.findMany({
                where: {
                    videoId: targetVideoId,
                    endSec: { gte: startSec },
                    startSec: { lte: endSec }
                },
                orderBy: { startSec: 'asc' },
                take: 40
            });

            if (segs.length > 0) {
                recordCitation({
                    videoId: video.id,
                    videoSlug: video.slug,
                    videoTitle: video.title,
                    startSec: segs[0].startSec,
                    endSec: segs[segs.length - 1].endSec,
                    timestamp: formatTimestamp(segs[0].startSec),
                    quote: segs.map(s => s.text).join(' ').slice(0, 220)
                });
            }

            return JSON.stringify(
                segs.map(s => ({
                    timestamp: formatTimestamp(s.startSec),
                    startSec: s.startSec,
                    endSec: s.endSec,
                    text: s.text
                }))
            );
        }

        return JSON.stringify({ error: `Unknown tool: ${name}` });
    };

    const client = getNvidiaClient();
    const model = getNvidiaModel();
    const recentHistory = history
        .slice(-6)
        .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));

    const messages: ChatCompletionMessageParam[] = [
        {
            role: 'system',
            content: `You are an AI Video Intelligence Agent for an educational LMS.
Use the provided tools to locate relevant videos, inspect chapters, and retrieve exact transcript timestamps before answering.
${videoId ? `The user is currently focused on videoId "${videoId}", though you may check other videos if asked.` : 'Search across the available video library.'}
Ground every factual claim in retrieved transcript evidence and cite video titles + timestamps as [MM:SS].`
        },
        ...recentHistory,
        { role: 'user', content: question }
    ];

    let finalAnswer = '';

    try {
        for (let iter = 0; iter < 5; iter++) {
            const response = await client.chat.completions.create({
                model,
                temperature: 0.2,
                max_tokens: 2500,
                ...({ chat_template_kwargs: { enable_thinking: false } } as Record<string, unknown>),
                messages,
                tools: AGENT_TOOLS,
                tool_choice: 'auto'
            });

            const message = response.choices[0]?.message;
            if (!message) break;

            const toolCalls = message.tool_calls ?? [];
            if (toolCalls.length === 0) {
                finalAnswer = cleanModelText(message.content ?? '');
                break;
            }

            messages.push(message);
            for (const call of toolCalls) {
                if (call.type !== 'function') continue;
                const result = await executeTool(call.function.name, call.function.arguments);
                messages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: result
                });
            }
        }
    } catch {
        // Fallback when the chosen NVIDIA NIM model does not support native function calling
        steps.push({ tool: 'search_transcripts', detail: `"${question}" (fallback)` });
        const [queryEmbedding] = await embedTexts([question], 'query');
        const hits = await searchSimilarChunks({
            queryEmbedding,
            videoId,
            includeUnpublished,
            limit: 6
        });

        for (const h of hits) {
            recordCitation({
                videoId: h.videoId,
                videoSlug: h.videoSlug,
                videoTitle: h.videoTitle,
                startSec: h.startSec,
                endSec: h.endSec,
                timestamp: formatTimestamp(h.startSec),
                quote: h.text.slice(0, 220),
                score: Number(h.score.toFixed(3))
            });
        }

        const context = hits
            .map(
                (h, i) =>
                    `[Hit ${i + 1} | "${h.videoTitle}" @ ${formatTimestamp(h.startSec)}]\n${h.text}`
            )
            .join('\n\n');

        const fallback = await client.chat.completions.create({
            model,
            temperature: 0.2,
            max_tokens: 2500,
            ...({ chat_template_kwargs: { enable_thinking: false } } as Record<string, unknown>),
            messages: [
                {
                    role: 'system',
                    content:
                        'Answer the user question strictly from the retrieved video transcript excerpts and cite video titles with [MM:SS] timestamps.'
                },
                ...recentHistory,
                {
                    role: 'user',
                    content: context
                        ? `Retrieved video excerpts:\n${context}\n\nQuestion: ${question}`
                        : `No indexed transcript excerpts matched yet. Let the user know clearly.\n\nQuestion: ${question}`
                }
            ]
        });
        finalAnswer = cleanModelText(fallback.choices[0]?.message?.content ?? '');
    }

    if (!finalAnswer) {
        finalAnswer = 'I completed the retrieval workflow but could not formulate a response. Please try rephrasing your question.';
    }

    const allCitations = Array.from(collectedCitations.values());
    const matchedCitations = allCitations.filter(c => finalAnswer.includes(c.timestamp));
    const citations = (matchedCitations.length > 0 ? matchedCitations : allCitations)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 6);

    return { answer: finalAnswer, citations, steps };
}
