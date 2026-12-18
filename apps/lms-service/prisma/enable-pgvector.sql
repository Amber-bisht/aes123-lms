-- Run once before `npx prisma db push` (and after `db push` for the HNSW index):
CREATE EXTENSION IF NOT EXISTS vector;
CREATE INDEX IF NOT EXISTS transcript_chunk_embedding_idx
  ON "TranscriptChunk" USING hnsw (embedding vector_cosine_ops);
