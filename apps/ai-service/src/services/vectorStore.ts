import crypto from 'crypto';
import { prisma } from '../db';
import { GeneratedChapter, SemanticChunkInput } from './intelligence';
import { TranscriptSegmentInput } from './providers';

export interface VectorSearchHit {
    chunkId: string;
    videoId: string;
    videoSlug: string | null;
    videoTitle: string;
    thumbnailUrl: string | null;
    startSec: number;
    endSec: number;
    text: string;
    score: number;
}

const toPgVectorLiteral = (embedding: number[]): string => `[${embedding.join(',')}]`;

/**
 * Atomically replaces a video's transcript segments, chapters, summary, and pgvector chunks.
 */
export async function saveVideoIntelligence(params: {
    videoId: string;
    summary: string;
    segments: TranscriptSegmentInput[];
    chapters: GeneratedChapter[];
    chunks: SemanticChunkInput[];
    embeddings: number[][];
}): Promise<void> {
    const { videoId, summary, segments, chapters, chunks, embeddings } = params;

    await prisma.$transaction(
        async tx => {
            await tx.transcriptSegment.deleteMany({ where: { videoId } });
            await tx.videoChapter.deleteMany({ where: { videoId } });
            await tx.transcriptChunk.deleteMany({ where: { videoId } });

            if (segments.length > 0) {
                await tx.transcriptSegment.createMany({
                    data: segments.map(s => ({
                        videoId,
                        startSec: s.startSec,
                        endSec: s.endSec,
                        text: s.text
                    }))
                });
            }

            if (chapters.length > 0) {
                await tx.videoChapter.createMany({
                    data: chapters.map(c => ({
                        videoId,
                        startSec: c.startSec,
                        endSec: c.endSec,
                        title: c.title,
                        summary: c.summary || null
                    }))
                });
            }

            if (chunks.length > 0) {
                const ids = chunks.map(() => crypto.randomUUID());
                const starts = chunks.map(c => c.startSec);
                const ends = chunks.map(c => c.endSec);
                const texts = chunks.map(c => c.text);
                const vecs = chunks.map((_, i) => (embeddings[i] ? toPgVectorLiteral(embeddings[i]) : null));

                await tx.$executeRawUnsafe(
                    `INSERT INTO "TranscriptChunk" (id, video_id, start_sec, end_sec, text, embedding, "createdAt")
                     SELECT id, $2, start_sec, end_sec, text, embedding::vector, NOW()
                     FROM UNNEST($1::text[], $3::double precision[], $4::double precision[], $5::text[], $6::text[])
                       AS t(id, start_sec, end_sec, text, embedding)`,
                    ids,
                    videoId,
                    starts,
                    ends,
                    texts,
                    vecs
                );
            }

            await tx.video.update({
                where: { id: videoId },
                data: {
                    aiStatus: 'READY',
                    summary,
                    aiError: null
                }
            });
        },
        { maxWait: 10_000, timeout: 30_000 }
    );
}

/**
 * Performs cosine similarity search in PostgreSQL pgvector across transcript chunks.
 */
export async function searchSimilarChunks(params: {
    queryEmbedding: number[];
    videoId?: string;
    includeUnpublished?: boolean;
    limit?: number;
}): Promise<VectorSearchHit[]> {
    const { queryEmbedding, videoId, includeUnpublished = false, limit = 8 } = params;
    const vecLiteral = toPgVectorLiteral(queryEmbedding);
    const safeLimit = Math.min(Math.max(limit, 1), 30);

    const rows = await prisma.$queryRawUnsafe<
        Array<{
            chunkId: string;
            videoId: string;
            videoSlug: string | null;
            videoTitle: string;
            thumbnailUrl: string | null;
            startSec: number;
            endSec: number;
            text: string;
            score: number;
        }>
    >(
        `SELECT
            tc.id AS "chunkId",
            tc.video_id AS "videoId",
            v.slug AS "videoSlug",
            v.title AS "videoTitle",
            v.thumbnail_url AS "thumbnailUrl",
            tc.start_sec AS "startSec",
            tc.end_sec AS "endSec",
            tc.text AS "text",
            (1 - (tc.embedding <=> $1::vector))::float AS "score"
         FROM "TranscriptChunk" tc
         INNER JOIN "Video" v ON v.id = tc.video_id
         WHERE tc.embedding IS NOT NULL
           AND v.status = 'READY'
           AND ($2::boolean = true OR v.published = true)
           AND ($3::text IS NULL OR tc.video_id = $3::text)
         ORDER BY tc.embedding <=> $1::vector ASC
         LIMIT $4`,
        vecLiteral,
        includeUnpublished,
        videoId ?? null,
        safeLimit
    );

    return rows;
}
