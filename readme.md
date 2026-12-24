# AES-128 LMS – AI-Powered Video Intelligence Platform

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![AWS](https://img.shields.io/badge/AWS-Lambda%20%7C%20S3%20%7C%20CloudFront-orange?style=for-the-badge&logo=amazon-aws)](https://aws.amazon.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-336791?style=for-the-badge&logo=postgresql)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma)](https://www.prisma.io/)

A full-stack learning and video intelligence platform built around two pillars: **encrypted adaptive HLS streaming** and **AI-searchable video knowledge**.

Admins upload raw videos straight to private S3 via presigned URLs. A single-pass **AWS Lambda (`lms-video-processor`)** transcodes **1080p + 480p AES-128 encrypted HLS** to private S3 (served via **CloudFront OAC signed URLs** + **per-session ECDH key handshake** and decrypted inside a **Web Worker**) while extracting mono **16 kHz MP3 audio**. An asynchronous **`apps/ai-service`** worker then runs **Groq Whisper ASR** (3-key round-robin), **NVIDIA NIM** summaries & chapter segmentation, and **Jina `jina-embeddings-v3` / Gemini embeddings + PostgreSQL `pgvector` (`1024d` HNSW)** for semantic search, timestamp-cited RAG Q&A, and multi-step tool-calling AI agent workflows.

---

## 🏗️ Architecture

```mermaid
graph TD
    Viewer((Viewer)) -->|"1. Google sign-in"| Web["Next.js 16 (apps/web)"]
    Web -->|"2. list and watch video"| API["lms-service (Express 5 + Prisma)"]

    subgraph Secure Video Pipeline
        Admin((Admin)) -->|"a. presigned PUT raw video"| S3_RAW["S3 Private Raw Bucket"]
        Admin -->|"b. start processing"| API
        API -->|"c. async invoke"| Lambda["AWS Lambda (lms-video-processor)"]
        S3_RAW -->|"source video"| Lambda
        Lambda -->|"1080p + 480p AES-128 HLS"| S3_PUB["S3 Private Processed Bucket"]
        Lambda -->|"16kHz mono MP3"| S3_RAW
        Lambda -->|"d. HMAC webhook"| API
        Viewer <-->|"3. P-256 ECDH + HKDF wrapped key"| API
        Viewer -->|"4. signed CloudFront URL, 10m TTL"| CF["CloudFront OAC"]
        CF -->|"5. encrypted .ts segments"| S3_PUB
        Viewer -->|"6. decrypt off main thread"| Worker["WebCrypto + Web Worker"]
    end

    subgraph AI Video Intelligence
        API -->|"wake webhook"| AI["ai-service (Express + SKIP LOCKED worker)"]
        S3_RAW -->|"10-min audio chunks"| AI
        AI -->|"Whisper ASR, 3-key RR"| Groq["Groq whisper-large-v3-turbo"]
        AI -->|"Summary, chapters, RAG and agent"| NIM["NVIDIA NIM (nemotron-3.5-lightning-30b-a3b)"]
        AI -->|"1024d embeddings"| Embed["Jina jina-embeddings-v3 (Gemini fallback)"]
        AI <-->|"vectors, segments, chapters, AIJob"| DB[("Neon PostgreSQL + pgvector")]
        API -->|"videos, users, playback logs and limits"| DB
    end
```

### Services & Workspace Layout

| Service | Path | Role |
|---|---|---|
| **Web App** | [`apps/web`](apps/web) | Next.js 16 frontend. `/` showcases the architecture and video catalogue with semantic search & AI agent assistant; `/[slug]` renders the rectangular encrypted player, Summary/Chapters/Transcript tabs, and side-by-side Ask AI chat; `/admin` and `/admin/user` handle uploads, editing, AI re-indexing, and user security monitoring. |
| **LMS API** | [`apps/lms-service`](apps/lms-service) | Express 5 + Prisma API. Handles Google/JWT auth, presigned raw S3 uploads, WebP thumbnail uploads, CloudFront URL signing (with HMAC `/api/cdn/*` fallback), ECDH key handshake, playback limits, Lambda webhooks, and internal `/api/ai/*` proxying. |
| **AI Service** | [`apps/ai-service`](apps/ai-service) | Internal Express + PostgreSQL `AIJob` (`FOR UPDATE SKIP LOCKED`) background worker. Splits audio into 10-minute chunks (`ffmpeg -c:a copy`), transcribes via Groq Whisper, generates summaries & chapters via NVIDIA NIM, indexes 45s overlapping transcript windows into `pgvector`, and serves RAG Q&A & agent endpoints. |
| **Video Processor** | [`apps/video-processor`](apps/video-processor) | AWS Lambda function (`lms-video-processor`, `ap-southeast-2`). Single-pass FFmpeg transcoder generating 1080p + 480p AES-128 HLS (10s `.ts` segments) into `S3_BUCKET_PUBLIC`, extracting 16 kHz mono MP3 audio into `S3_BUCKET_RAW`, and notifying the API via HMAC-signed webhook. |

---

## ✨ Key Features

### 🔐 Encrypted HLS Playback & Hardening
- **Private S3 + Signed CloudFront Delivery:** Both raw and processed S3 buckets are private. CloudFront uses Origin Access Control (OAC) and RSA Key Pair folder-signed URLs (default 10-minute TTL, auto-renewed at 60%). If `NEXT_PUBLIC_CLOUDFRONT_URL` is unset, `lms-service` falls back to HMAC-signed streaming at `GET /api/cdn/*`.
- **ECDH Key Handshake + Web Worker Decryption:** Browser and API negotiate an ephemeral **P-256 ECDH + HKDF** wrapping key; the AES-128 video key is sent wrapped with **AES-256-GCM**, unwrapped in WebCrypto into a **non-extractable `CryptoKey`**, and segments are decrypted inside a Web Worker.
- **Dynamic Watermark:** Renders viewer email and session timestamp inside a closed Shadow DOM overlay that moves every 45 seconds; tampering pauses playback.
- **Server-Side Limits & Auditing:** Playback key handshakes are rate-limited and logged (`10` per video/hour, `60`/hour total per user), flagging heavy key requests (`KEY_REQUEST_LIMIT`) and multi-IP access (`MANY_IPS`) for review in `/admin/user`.
- **Strict Boot & Auth Guards:** Refuses to boot without 32+ char `JWT_SECRET` and `VIDEO_KEY_SECRET`, validates Google ID tokens, assigns roles via `ADMIN_EMAILS`, and reads client IPs using `TRUST_PROXY_HOPS`.

### 🤖 AI Video Intelligence (`apps/ai-service`)
- **Zero-Idle Async Queue:** Transcode webhook inserts/updates an `AIJob` row and wakes `ai-service` (`POST /api/ai/internal/wake`), with `FOR UPDATE SKIP LOCKED` claiming and stale-lock recovery.
- **10-Min Audio Chunking + Multi-Key Whisper:** Splits extracted MP3 into ≤10-minute segments and transcribes with **Groq `whisper-large-v3-turbo`** across comma-separated `GROQ_API_KEY`s in round-robin rotation with automatic retry on `429`/transient errors.
- **Automated Summary & Chapters:** **NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`)** produces markdown summaries and clickable timestamped chapters.
- **Semantic Vector Search (`pgvector`):** Indexes 45-second overlapping transcript windows using **Jina `jina-embeddings-v3`** (`1024` dimensions, HNSW cosine index), with automatic failover to **Gemini `gemini-embedding-001`**.
- **RAG Q&A & Multi-Step Agent:** Signed-in users can ask questions grounded in timestamped transcript chunks (both single-video `/[slug]` chat and multi-video agent mode). Non-admin users are capped at 100 lifetime AI chat messages (`User.aiMessageCount`).

---

## 🔌 API Routes

All public routes are exposed by `apps/lms-service` under `/api` (with `/api/ai/*` proxied internally to `ai-service:5003`).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/videos` | Public | Published video catalogue (`id`, `slug`, `title`, `description`, signed `thumbnailUrl`, `qualities`, `aiStatus`). |
| `GET` | `/api/videos/:idOrSlug` | Public | Single published video metadata by ID or slug. |
| `POST` | `/api/auth/google` | Public | Exchanges Google ID token for API JWT. |
| `GET` | `/api/videos/:id/play` | Signed in | Short-lived signed CloudFront/fallback playlist URL (`?renew=1` for renewal). |
| `POST` | `/api/videos/:id/handshake` | Signed in | P-256 ECDH handshake returning the AES-256-GCM wrapped video key. |
| `GET` | `/api/cdn/*` | Signed URL | HMAC-signed private S3 streaming fallback when CloudFront is unconfigured. |
| `POST` | `/api/webhooks/transcode` | HMAC | Callback from `lms-video-processor` Lambda finalizing video status and waking `ai-service`. |
| `GET` | `/api/admin/videos` | Admin | All videos (including `PROCESSING`, `FAILED`, and unpublished). |
| `POST` | `/api/admin/videos/upload-url` | Admin | Creates video record and returns 1h presigned PUT URL for `S3_BUCKET_RAW`. |
| `POST` | `/api/admin/videos/:id/process` | Admin | Triggers (or retries) Lambda transcode + audio extraction. |
| `PATCH` | `/api/admin/videos/:id` | Admin | Updates title, slug, markdown description, thumbnail key, or published flag. |
| `DELETE` | `/api/admin/videos/:id` | Admin | Deletes video record from PostgreSQL (S3 objects are retained). |
| `POST` | `/api/admin/upload-image` | Admin | Converts uploaded thumbnail to WebP (`1200px` max) and uploads to `S3_BUCKET_PUBLIC`. |
| `GET` | `/api/admin/users` | Admin | Paginated user list with AI count, IP logs, recent sessions, and security flags. |
| `GET` | `/api/ai/videos/:id` | Signed in | Summary, timestamped chapters, and transcript segments for a video. |
| `GET` | `/api/ai/search?q=...` | Signed in | Semantic vector search across transcript windows with timestamps and scores. |
| `POST` | `/api/ai/videos/:id/ask` | Signed in | Single-video RAG Q&A with clickable timestamp citations. |
| `POST` | `/api/ai/agent/ask` | Signed in | Multi-step tool-calling AI agent across videos, chapters, and search hits. |
| `POST` | `/api/ai/admin/videos/:id/process` | Admin | Manually enqueue or retry AI transcription, chaptering, and embeddings. |

---

## 🛠️ Tech Stack

- **Frontend:** Next.js 16 (App Router, Turbopack), TypeScript, Tailwind CSS, `hls.js`, WebCrypto + Web Workers, NextAuth (Google).
- **Backend:** Node.js, Express 5, Prisma ORM, PostgreSQL (Neon) + `pgvector`.
- **Media & Cloud:** AWS Lambda (`lms-video-processor` + FFmpeg), Amazon S3 (private raw & processed buckets), Amazon CloudFront (OAC + Key Pair signed URLs).
- **AI Providers:** Groq (`whisper-large-v3-turbo`), NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`), Jina AI (`jina-embeddings-v3`), Google Gemini (`gemini-embedding-001` fallback).
- **Deployment:** Docker Compose (`lms-service` + internal `ai-service`), GitHub Actions + GHCR -> VPS, Next.js on Vercel.

---

## 🚀 Local Setup

### 1. Environment Variables
Copy [`.env.example`](.env.example) to `.env` at the repository root (plus `apps/lms-service/.env` and `apps/web/.env` if running workspaces individually) and populate your credentials:
- **Core / Security:** `DATABASE_URL`, `JWT_SECRET`, `VIDEO_KEY_SECRET`, `WEBHOOK_SECRET`, `ADMIN_EMAILS`, `FRONTEND_URL`, `TRUST_PROXY_HOPS`
- **Google Auth:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`
- **AWS Media & CDN:** `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET_RAW`, `S3_BUCKET_PUBLIC`, `LAMBDA_FUNCTION_NAME`, `NEXT_PUBLIC_CLOUDFRONT_URL`, `CLOUDFRONT_KEY_PAIR_ID`, `CLOUDFRONT_PRIVATE_KEY`
- **AI Models:** `GROQ_API_KEY` (comma-separated keys), `GROQ_ASR_MODEL`, `NVIDIA_API_KEY`, `NVIDIA_MODEL`, `NVIDIA_BASE_URL`, `JINA_API_KEY`, `JINA_EMBEDDING_MODEL`, `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL`
- **Service URLs:** `AI_SERVICE_URL` (`http://localhost:5003` locally, `http://ai-service:5003` in Docker), `NEXT_PUBLIC_API_URL` (`http://localhost:5002/api`)

### 2. Database Setup
Ensure the `vector` extension is enabled on PostgreSQL (`CREATE EXTENSION IF NOT EXISTS vector;`) and push the Prisma schema:
```bash
cd apps/lms-service && npx prisma db push
```

### 3. Run Locally
```bash
npm install
npm run dev
```
This starts all three workspaces concurrently:
- **Web:** `http://localhost:3000`
- **LMS API:** `http://localhost:5002`
- **AI Service:** `http://localhost:5003`

### 4. Production Deployment
- **Backend (`lms-service` + `ai-service`):** Pushing changes under `apps/lms-service/**`, `apps/ai-service/**`, or `docker-compose.yml` to `main` triggers [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), building images to GHCR and restarting containers via `docker compose up -d` on the VPS (with `lms-service` mapped to port `5004:5002` and `ai-service` internal on `5003`).
- **Transcoder Lambda (`apps/video-processor`):** Build with `npm run build --workspace=video-processor` and deploy to AWS Lambda (`lms-video-processor`) with an FFmpeg layer, S3 read/write permissions for `S3_BUCKET_RAW` and `S3_BUCKET_PUBLIC`, `PUBLIC_API_URL`, and `WEBHOOK_SECRET`.
- **Frontend (`apps/web`):** Deployed on Vercel with `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_CLOUDFRONT_URL`, and NextAuth/Google environment variables.

---

Developed by [Amber Bisht](https://github.com/Amber-bisht)
