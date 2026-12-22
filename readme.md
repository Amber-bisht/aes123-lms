# AES-128 LMS – AI-Powered Video Intelligence Platform

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![AWS](https://img.shields.io/badge/AWS-MediaConvert%20%7C%20S3%20%7C%20CloudFront-orange?style=for-the-badge&logo=amazon-aws)](https://aws.amazon.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-336791?style=for-the-badge&logo=postgresql)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma)](https://www.prisma.io/)

A full-stack learning and video intelligence platform built around two pillars: **video that is hard to download** and **AI-searchable video knowledge**. An admin uploads an MP4, **AWS Elemental MediaConvert** turns it into **AES-128 encrypted HLS** (480p & 1080p) delivered through **signed CloudFront URLs** and a **per-session ECDH key handshake**, while an internal **`apps/ai-service`** microservice asynchronously runs **Groq Whisper ASR**, **NVIDIA NIM** summaries & chapter segmentation, and **Jina `jina-embeddings-v3` / Gemini embeddings + `pgvector`** semantic search, RAG Q&A, and multi-step AI agent workflows.

---

## 🏗️ Architecture

```mermaid
graph TD
    User((Viewer)) -->|1. Google sign-in| Web[Next.js app]
    Web -->|2. list / play| API[API service - Express + Prisma]

    subgraph Secure playback
        User <-->|3. ECDH handshake: wrapped AES key| API
        User -->|4. signed URL| CF[CloudFront]
        CF -->|5. encrypted HLS segments| S3_PUB[S3 processed bucket]
        User -->|6. decrypt in a Web Worker| Worker[Worker thread]
    end

    Admin((Admin)) -->|a. upload MP4 via presigned URL| S3_RAW[S3 raw bucket]
    Admin -->|b. start processing| API
    API -->|c. CreateJob with a fresh key| MC[AWS Elemental MediaConvert]
    S3_RAW -->|source file| MC
    MC -->|1080p + 480p encrypted HLS| S3_PUB
    API -->|d. GetJob until it finishes| MC
    API -->|videos, users, playback log and limits| DB[(PostgreSQL)]
```

| Part | Path | What it does |
|---|---|---|
| Web | `apps/web` | Next.js 16. `/` lists videos with semantic search, an AI agent assistant, and a seekable player with Summary/Chapters/Transcript/Ask AI tabs. `/admin` manages uploads, AI indexing, and users. |
| LMS API | `apps/lms-service` | Express + Prisma. Auth, video catalogue, playback handshake, admin routes, MediaConvert tracking, and internal proxy for `/api/ai/*`. |
| AI Service | `apps/ai-service` | Internal Express + async DB worker. Extracts audio via `ffmpeg`, runs Groq `whisper-large-v3-turbo` ASR, NVIDIA NIM summary/chapters/RAG/agent, and Jina `jina-embeddings-v3` / Gemini embeddings + `pgvector` indexing. |
| Video Processor | `apps/video-processor` | AWS Lambda dual processor (`ap-southeast-2`). Produces 1080p + 480p AES-128 encrypted HLS in `S3_BUCKET_PUBLIC` and extracts 16 kHz MP3 audio in `S3_BUCKET_RAW`, calling back via HMAC-signed webhook. |
| Transcoding | AWS Lambda (`lms-video-processor`) | Serverless FFmpeg (`3008 MB`, `900s` timeout) producing 1080p and 480p AES-128 encrypted HLS + extracted MP3 audio in one pass. |

MediaConvert replaced an FFmpeg Lambda: Lambda stops after 15 minutes, which long videos exceed. MediaConvert jobs are not bound by it.

---

## 🔐 How playback is protected

1. **Encrypted segments.** The API generates a random AES-128 key for each video and hands it to MediaConvert as a static key. Every `.ts` segment in S3 is encrypted with it, each with its own IV (its sequence number). In the database the key is itself stored encrypted.
2. **Short-lived signed URLs.** The playlist and segments are only reachable through CloudFront URLs signed for that one video's folder and valid for 10 minutes. The player asks for a fresh signature before the old one runs out, so long videos keep playing. The public catalogue never contains a video URL.
3. **Wrapped key delivery.** The key is never sent in a readable form. Browser and API do an ECDH exchange (P-256), derive a one-time wrapping key from it with HKDF, and the API sends the video key wrapped with AES-256-GCM. The player unwraps it inside the browser's crypto engine straight into a non-extractable key, so the raw key is not on the wire and not visible to page scripts.
4. **Decryption in a Web Worker.** Segments are fetched and decrypted off the main thread.
5. **Moving watermark.** The viewer's email and the time the session started are drawn over the video inside a closed Shadow DOM and move every 45 seconds. Removing or hiding it pauses playback.
6. **Limits enforced by the server.** The browser is not asked to report on itself. The API logs every key it hands out and limits them per account (10 per video per hour, 60 per hour overall). Requests beyond that are refused and the account is flagged for the admin, as is an account playing from many addresses in a day.

This is a deterrent, not DRM. The browser has to be able to decrypt the video, so someone who signs in and writes their own client can still obtain a key. What the design does is keep the key out of reach of anyone without an account and of casual tools, and make heavy use visible and limited on the server.

### Other hardening

- The service refuses to start without `JWT_SECRET` and `VIDEO_KEY_SECRET` (32+ characters each). Keep `VIDEO_KEY_SECRET` safe: without it the stored video keys cannot be opened.
- Admin routes check the role in the database on every request, and `ADMIN_EMAILS` decides the role at each sign-in. Only Google-verified addresses are accepted.
- Every route is rate limited. The client address comes from the trusted proxy hops only (`TRUST_PROXY_HOPS`), never from headers a client can set.
- The web app sends a Content-Security-Policy and the usual no-sniff, no-frame and referrer headers; the API answers with `no-store`.
- Deleting a video removes its database row only. The original upload and the encrypted output stay in S3.

---

## 🔌 API

All routes are served by `apps/lms-service` under `/api`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/videos` | Public | Published videos: id, title, description, thumbnail, qualities, date. No video URL, no keys. |
| POST | `/api/auth/google` | Public | Exchange a Google ID token for the API's JWT (called by NextAuth). |
| GET | `/api/videos/:id/play` | Signed in | Signed CloudFront playlist URL and its lifetime in seconds. The player calls it again with `?renew=1` before it expires. |
| POST | `/api/videos/:id/handshake` | Signed in | ECDH exchange. Returns the video key wrapped for this session. Logged and limited per account. |
| GET | `/api/admin/videos` | Admin | Every video, including processing, failed and unpublished ones. Also checks running MediaConvert jobs and moves them to `READY` or `FAILED`. |
| POST | `/api/admin/videos/upload-url` | Admin | Creates the video as `PROCESSING` and returns a presigned S3 upload URL. |
| POST | `/api/admin/videos/:id/process` | Admin | Called when the upload has finished: submits the MediaConvert job. Also retries a failed video. |
| PATCH | `/api/admin/videos/:id` | Admin | Edit title, description, thumbnail, published. |
| DELETE | `/api/admin/videos/:id` | Admin | Delete a video (database row only; the S3 files stay). |
| POST | `/api/admin/upload-image` | Admin | Thumbnail upload, resized and converted to WebP. |
| GET | `/api/admin/users` | Admin | Paginated users with security flags, recent sessions and address/device history. |
| POST | `/api/webhooks/transcode` | HMAC | Callback from `apps/video-processor` Lambda marking video `READY`/`FAILED` and waking `ai-service`. |
| GET | `/api/cdn/*` | Signed URL | HMAC-signed private S3 streaming fallback active whenever `NEXT_PUBLIC_CLOUDFRONT_URL` is unset. |
| GET | `/api/ai/videos/:id` | Signed in | Video summary, timestamped chapters, and ASR transcript segments (proxied to `ai-service`). |
| GET | `/api/ai/search?q=...` | Public / Signed in | Semantic vector search (`pgvector`) across transcript chunks with timestamped hits. |
| POST | `/api/ai/videos/:id/ask` | Signed in | Single-video RAG Q&A grounded in transcript chunks with timestamp citations. |
| POST | `/api/ai/agent/ask` | Signed in | Multi-step tool-calling AI agent workflow across videos, chapters, and transcript windows. |
| POST | `/api/ai/admin/videos/:id/process` | Admin | Manually enqueue or retry asynchronous AI transcription, chaptering, and embedding indexing. |

Admins are the Google accounts listed in `ADMIN_EMAILS`.

MediaConvert never calls the API. The admin page re-lists the videos every 10 seconds while a job is running, and each listing asks MediaConvert for the job status, so no webhook, queue or public callback is needed.

---

## 🛠️ Tech stack

- **Frontend**: Next.js 16, TypeScript, Tailwind CSS, hls.js, Web Workers, NextAuth (Google).
- **Backend**: Node.js, Express 5, Prisma, PostgreSQL (Neon).
- **AWS**: Elemental MediaConvert (transcode and encrypt), S3 (raw and processed buckets), CloudFront (signed delivery).
- **Deploy**: Docker Compose on a VPS, GitHub Actions, GHCR.

---

## 📖 Getting started

1. **Environment.** Copy `.env.example` to `.env` (and to `apps/lms-service/.env` and `apps/web/.env` for local dev) and fill in the values.
2. **Database.**
   ```bash
   cd apps/lms-service && npx prisma db push
   ```
3. **Run.**
   ```bash
   npm install && npm run dev
   ```
   The web app runs on `http://localhost:3000` and the API on `http://localhost:5002`.

### Upgrading a database from the course-based version

Earlier versions had courses, lectures and payments. `apps/lms-service/prisma/migrate-to-videos.sql` converts such a database in one transaction: every processed video is kept, takes the title and description of the lecture it belonged to, and the course tables are dropped. It cannot be undone, so back up first.

```bash
cd apps/lms-service && npx prisma db execute --file prisma/migrate-to-videos.sql --schema prisma/schema.prisma
```

### AWS setup for transcoding

MediaConvert needs two things in IAM, both one-off.

1. **A role MediaConvert can assume.** Trusted service `mediaconvert.amazonaws.com`, with read access to the raw bucket and write access to the public bucket. Put its ARN in `MEDIACONVERT_ROLE_ARN`.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::RAW_BUCKET/*" },
       { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::PUBLIC_BUCKET/*" }
     ]
   }
   ```

   The `MediaConvert_Default_Role` that the MediaConvert console offers to create also works; it has full S3 access.

2. **Permissions for the API's own IAM user** (the keys in `AWS_ACCESS_KEY_ID`), on top of its S3 permissions:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": ["mediaconvert:CreateJob", "mediaconvert:GetJob"], "Resource": "*" },
       {
         "Effect": "Allow",
         "Action": "iam:PassRole",
         "Resource": "arn:aws:iam::ACCOUNT_ID:role/ROLE_NAME",
         "Condition": { "StringEquals": { "iam:PassedToService": "mediaconvert.amazonaws.com" } }
       }
     ]
   }
   ```

Jobs run in `AWS_REGION`, which should be the region the buckets are in. Raw uploads go to `uploads/` in the raw bucket and the output to `videos/<id>/hls/` in the public bucket.

A source with no audio track fails its first job with MediaConvert's "missing audio" error; the API then resubmits it once as video only.

If you are coming from the Lambda version, delete the old video-processor Lambda and its S3 trigger. Its paths do not collide with the new ones, but it would still run on uploads.

### What a job costs

MediaConvert bills per minute of output, and has no free tier. Each video produces two outputs, and 1080p counts double, so one minute of video is 3 billed minutes. Content encryption is listed as a Professional-tier feature, at $0.012 per billed minute in us-east-1 and ap-south-1 ($0.0136 in eu-west-1). That is about $0.036 per minute of video, or roughly $2.20 for a one-hour upload, paid once per transcode. These are list prices as of December 2026; check the [pricing page](https://aws.amazon.com/mediaconvert/pricing/) for current figures.

---

Developed by [Amber Bisht](https://github.com/Amber-bisht)
