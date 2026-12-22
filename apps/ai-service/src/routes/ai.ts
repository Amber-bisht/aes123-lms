import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { formatTimestamp, INTERNAL_WEBHOOK_SECRET } from '../config';
import { prisma } from '../db';
import { authenticateJWT, AuthRequest, isAdminUser, requireAdmin } from '../middleware/auth';
import { enforceLifetimeAIMessageLimit } from '../middleware/quota';
import { runVideoAgent } from '../services/agent';
import { embedTexts } from '../services/providers';
import { answerVideoQuestion, ChatTurn } from '../services/rag';
import { searchSimilarChunks } from '../services/vectorStore';
import { enqueueAIJob, wakeAIWorker } from '../worker/processor';

const router = Router();

// GET /api/ai/videos/:id - summary, timestamped chapters, and transcript segments for one video
router.get('/videos/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
    try {
        const admin = await isAdminUser(req.user);
        const key = String(req.params.id);
        const video = await prisma.video.findFirst({
            where: {
                OR: [{ id: key }, { slug: key }],
                status: 'READY',
                ...(admin ? {} : { published: true })
            },
            select: {
                id: true,
                title: true,
                aiStatus: true,
                summary: true,
                aiError: true,
                chapters: {
                    orderBy: { startSec: 'asc' },
                    select: { id: true, startSec: true, endSec: true, title: true, summary: true }
                },
                transcriptSegments: {
                    orderBy: { startSec: 'asc' },
                    select: { id: true, startSec: true, endSec: true, text: true }
                }
            }
        });

        if (!video) {
            return res.status(404).json({ error: 'Video not found' });
        }

        res.json({
            videoId: video.id,
            title: video.title,
            aiStatus: video.aiStatus,
            summary: video.summary,
            aiError: admin ? video.aiError : null,
            chapters: video.chapters,
            segments: video.transcriptSegments
        });
    } catch (error) {
        console.error('Fetch Video Intelligence Error:', error);
        res.status(500).json({ error: 'Failed to load video intelligence' });
    }
});

// GET /api/ai/search?q=...&limit=... - semantic vector search across transcripts (auth required)
router.get('/search', authenticateJWT, async (req: AuthRequest, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (query.length < 2) {
        return res.status(400).json({ error: 'Search query must be at least 2 characters' });
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 20);

    try {
        const admin = await isAdminUser(req.user);
        const [queryEmbedding] = await embedTexts([query], 'query');
        const hits = await searchSimilarChunks({
            queryEmbedding,
            includeUnpublished: admin,
            limit
        });

        res.json({
            query,
            results: hits.map(h => ({
                chunkId: h.chunkId,
                videoId: h.videoId,
                videoSlug: h.videoSlug,
                videoTitle: h.videoTitle,
                startSec: h.startSec,
                endSec: h.endSec,
                timestamp: formatTimestamp(h.startSec),
                snippet: h.text,
                score: Number(h.score.toFixed(3))
            }))
        });
    } catch (error) {
        console.error('Semantic Search Error:', error);
        const message = error instanceof Error ? error.message : 'Semantic search failed';
        res.status(500).json({ error: message });
    }
});

// POST /api/ai/videos/:id/ask - single-video RAG Q&A with timestamp-grounded citations
router.post('/videos/:id/ask', authenticateJWT, enforceLifetimeAIMessageLimit, async (req: AuthRequest, res: Response) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const history = Array.isArray(req.body?.history) ? (req.body.history as ChatTurn[]) : [];

    if (!question) {
        return res.status(400).json({ error: 'question is required' });
    }

    try {
        const admin = await isAdminUser(req.user);
        const result = await answerVideoQuestion({
            videoId: String(req.params.id),
            question,
            includeUnpublished: admin,
            history
        });
        res.json(result);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to answer question';
        if (message === 'Video not found') return res.status(404).json({ error: message });
        console.error('Video RAG Error:', error);
        res.status(500).json({ error: message });
    }
});

// POST /api/ai/agent/ask - multi-step AI agent workflow for contextual video retrieval
router.post('/agent/ask', authenticateJWT, enforceLifetimeAIMessageLimit, async (req: AuthRequest, res: Response) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const videoId = typeof req.body?.videoId === 'string' && req.body.videoId.trim() ? req.body.videoId.trim() : undefined;
    const history = Array.isArray(req.body?.history) ? (req.body.history as ChatTurn[]) : [];

    if (!question) {
        return res.status(400).json({ error: 'question is required' });
    }

    try {
        const admin = await isAdminUser(req.user);
        const result = await runVideoAgent({
            question,
            videoId,
            includeUnpublished: admin,
            history
        });
        res.json(result);
    } catch (error) {
        console.error('AI Agent Error:', error);
        const message = error instanceof Error ? error.message : 'AI agent failed';
        res.status(500).json({ error: message });
    }
});

// POST /api/ai/admin/videos/:id/process - trigger or retry async AI indexing
router.post('/admin/videos/:id/process', authenticateJWT, requireAdmin, async (req: AuthRequest, res: Response) => {
    const id = String(req.params.id);

    try {
        const video = await prisma.video.findUnique({
            where: { id },
            select: { id: true, status: true, sourceKey: true, aiStatus: true }
        });

        if (!video) return res.status(404).json({ error: 'Video not found' });
        if (video.status !== 'READY') return res.status(409).json({ error: 'Video must finish transcoding before AI indexing' });
        if (!video.sourceKey) return res.status(409).json({ error: 'Source video key missing' });
        if (video.aiStatus === 'PROCESSING') {
            return res.json({ videoId: id, aiStatus: 'PROCESSING' });
        }

        await enqueueAIJob(id);
        wakeAIWorker();
        res.json({ videoId: id, aiStatus: 'PENDING' });
    } catch (error) {
        console.error('Enqueue AI Job Error:', error);
        res.status(500).json({ error: 'Failed to queue AI job' });
    }
});

// POST /api/ai/internal/wake - internal webhook called by lms-service right after transcoding finishes
router.post('/internal/wake', (req: Request, res: Response) => {
    const provided = typeof req.headers['x-internal-secret'] === 'string' ? req.headers['x-internal-secret'] : '';
    const a = Buffer.from(provided);
    const b = Buffer.from(INTERNAL_WEBHOOK_SECRET);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.sendStatus(403);
    }

    wakeAIWorker();
    res.json({ ok: true });
});

export default router;
