import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient();

/**
 * Ensures the pgvector extension and HNSW cosine index exist.
 * Safe to run repeatedly on startup; logs a warning if pgvector is unavailable.
 */
export async function ensurePgVector(): Promise<void> {
    try {
        await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS vector;');
        await prisma.$executeRawUnsafe(
            'CREATE INDEX IF NOT EXISTS transcript_chunk_embedding_idx ON "TranscriptChunk" USING hnsw (embedding vector_cosine_ops);'
        );
    } catch (error) {
        console.warn('pgvector initialization skipped or failed:', error instanceof Error ? error.message : error);
    }
}
