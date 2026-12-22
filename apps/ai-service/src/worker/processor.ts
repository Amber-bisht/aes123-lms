import { AI_POLL_INTERVAL_MS, AI_STALE_LOCK_MINUTES } from '../config';
import { prisma } from '../db';
import { extractAudioChunksFromS3 } from '../services/audio';
import { buildSemanticChunks, generateSummaryAndChapters } from '../services/intelligence';
import { embedTexts, transcribeAudioFile, TranscriptSegmentInput } from '../services/providers';
import { saveVideoIntelligence } from '../services/vectorStore';

let activeWorkerLoop = false;
let isProcessing = false;

export async function enqueueAIJob(videoId: string): Promise<void> {
    await prisma.$transaction([
        prisma.video.update({
            where: { id: videoId },
            data: { aiStatus: 'PENDING', aiError: null }
        }),
        prisma.aIJob.upsert({
            where: { videoId },
            create: { videoId, status: 'PENDING', attempts: 0, error: null },
            update: { status: 'PENDING', attempts: 0, lockedAt: null, error: null }
        })
    ]);
}

async function claimNextJob(): Promise<{ id: string; videoId: string } | null> {
    // Re-queue jobs whose worker died mid-flight past the lock window
    await prisma.$executeRawUnsafe(
        `UPDATE "AIJob"
         SET status = 'PENDING', locked_at = NULL
         WHERE status = 'PROCESSING'
           AND locked_at < NOW() - ($1::int * INTERVAL '1 minute')
           AND attempts < 3`,
        AI_STALE_LOCK_MINUTES
    );

    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; videoId: string }>>(
        `UPDATE "AIJob"
         SET status = 'PROCESSING',
             locked_at = NOW(),
             attempts = attempts + 1,
             "updatedAt" = NOW()
         WHERE id = (
             SELECT id FROM "AIJob"
             WHERE status = 'PENDING'
             ORDER BY "createdAt" ASC
             FOR UPDATE SKIP LOCKED
             LIMIT 1
         )
         RETURNING id, video_id AS "videoId"`
    );

    return rows[0] ?? null;
}

async function processVideoJob(jobId: string, videoId: string): Promise<void> {
    const video = await prisma.video.findUnique({
        where: { id: videoId },
        select: { id: true, title: true, sourceKey: true, audioKey: true }
    });

    const mediaKey = video?.audioKey || video?.sourceKey;
    if (!video || !mediaKey) {
        const reason = 'Source video or extracted audio file is missing for AI processing';
        await prisma.aIJob.update({ where: { id: jobId }, data: { status: 'FAILED', error: reason, lockedAt: null } });
        if (video) {
            await prisma.video.update({ where: { id: videoId }, data: { aiStatus: 'FAILED', aiError: reason } });
        }
        return;
    }

    await prisma.video.update({
        where: { id: videoId },
        data: { aiStatus: 'PROCESSING', aiError: null }
    });

    let cleanup: (() => Promise<void>) | undefined;
    try {
        const extracted = await extractAudioChunksFromS3(mediaKey);
        cleanup = extracted.cleanup;

        const segments: TranscriptSegmentInput[] = [];
        for (const chunk of extracted.chunks) {
            const chunkSegments = await transcribeAudioFile(chunk.filePath, chunk.offsetSec);
            segments.push(...chunkSegments);
        }

        const { summary, chapters } = await generateSummaryAndChapters(video.title, segments);
        const semanticChunks = buildSemanticChunks(segments);
        const embeddings = await embedTexts(semanticChunks.map(c => c.text), 'passage');

        await saveVideoIntelligence({
            videoId: video.id,
            summary,
            segments,
            chapters,
            chunks: semanticChunks,
            embeddings
        });

        await prisma.aIJob.update({
            where: { id: jobId },
            data: { status: 'COMPLETED', error: null, lockedAt: null }
        });
        console.log(`AI pipeline completed for video ${videoId} (${segments.length} segments, ${chapters.length} chapters)`);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown AI processing error';
        console.error(`AI pipeline failed for video ${videoId}:`, error);
        await prisma.$transaction([
            prisma.video.update({
                where: { id: videoId },
                data: { aiStatus: 'FAILED', aiError: message }
            }),
            prisma.aIJob.update({
                where: { id: jobId },
                data: { status: 'FAILED', error: message, lockedAt: null }
            })
        ]);
    } finally {
        if (cleanup) await cleanup();
    }
}

async function pollOnce(): Promise<void> {
    if (isProcessing) return;
    isProcessing = true;
    try {
        while (true) {
            const job = await claimNextJob();
            if (!job) break;
            await processVideoJob(job.id, job.videoId);
        }
    } catch (error) {
        console.error('AI worker poll error:', error);
    } finally {
        isProcessing = false;
    }
}

export function wakeAIWorker(): void {
    void pollOnce();
}

export function startAIWorker(): void {
    if (activeWorkerLoop) return;
    activeWorkerLoop = true;

    void pollOnce();
    setInterval(() => {
        void pollOnce();
    }, AI_POLL_INTERVAL_MS).unref();

    console.log(`AI background worker started (poll every ${AI_POLL_INTERVAL_MS}ms)`);
}
