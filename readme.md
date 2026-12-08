# AES-128 LMS: Encrypted Video Streaming Demo

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![AWS](https://img.shields.io/badge/AWS-Lambda%20%7C%20S3%20%7C%20CloudFront-orange?style=for-the-badge&logo=amazon-aws)](https://aws.amazon.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose-blue?style=for-the-badge&logo=docker)](https://www.docker.com/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma)](https://www.prisma.io/)

A small learning-platform demo built around one idea: **video that is hard to download**. An admin uploads an MP4, a Lambda turns it into **AES-128 encrypted HLS**, and signed-in users play it through **signed CloudFront URLs** with the key delivered over a **per-session ECDH handshake**.

It is a portfolio project, so it is deliberately small: one public page, one admin page, one API service, one Lambda.

---

## 🏗️ Architecture

```mermaid
graph TD
    User((Viewer)) -->|1. Google sign-in| Web[Next.js app]
    Web -->|2. list / play| API[API service - Express + Prisma]

    subgraph Secure playback
        User <-->|3. ECDH handshake: encrypted AES key| API
        User -->|4. signed URL| CF[CloudFront]
        CF -->|5. encrypted HLS segments| S3_PUB[S3 processed bucket]
        User -->|6. decrypt in a Web Worker| Worker[Worker thread]
        Worker -->|7. rapid-download flag| API
    end

    Admin((Admin)) -->|upload MP4 via presigned URL| S3_RAW[S3 raw bucket]
    S3_RAW -->|S3 event| Lambda[Lambda video processor - FFmpeg]
    Lambda -->|transcode + encrypt| S3_PUB
    Lambda -->|key, IV, playlist URL| API
    API --> DB[(PostgreSQL)]
```

| Part | Path | What it does |
|---|---|---|
| Web | `apps/web` | Next.js 16. `/` lists the videos and plays them in an overlay. `/admin` uploads and manages videos and shows users. |
| API | `apps/lms-service` | Express + Prisma. Auth, video catalogue, playback handshake, admin routes. |
| Video processor | `apps/video-processor` | AWS Lambda with an FFmpeg layer. Transcodes to 1080p + 480p HLS and encrypts every segment. |

---

## 🔐 How playback is protected

1. **Encrypted segments.** Each video gets its own random AES-128 key and IV. Every `.ts` segment in S3 is encrypted with it.
2. **Signed URLs.** The playlist and segments are only reachable through CloudFront URLs signed for one hour. The public catalogue never contains a video URL.
3. **ECDH handshake.** The browser generates a P-256 key pair, the API answers with its own, and both derive the same secret. The API sends the video's AES key encrypted with that secret (AES-256-GCM), so the key never crosses the network in the clear.
4. **Decryption in a Web Worker.** Segments are fetched and decrypted off the main thread, and the key is held as a non-extractable `CryptoKey`.
5. **Moving watermark.** The viewer's email is drawn over the video inside a closed Shadow DOM and moves every 45 seconds. Removing or hiding it pauses playback.
6. **Behaviour flags.** If the worker sees segments being pulled much faster than playback needs, it flags the account. Each handshake also logs IP and device, and the admin page turns that into a simple account-sharing risk signal.

This raises the cost of casual downloading. It is not DRM: a determined user who controls their own browser can still get the stream.

---

## 🔌 API

All routes are served by `apps/lms-service` under `/api`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/videos` | Public | Published videos: id, title, description, thumbnail, qualities, date. No video URL, no keys. |
| POST | `/api/auth/google` | Public | Exchange a Google ID token for the API's JWT (called by NextAuth). |
| GET | `/api/videos/:id/play` | Signed in | Signed CloudFront playlist URL, valid for one hour. |
| POST | `/api/videos/:id/handshake` | Signed in | ECDH exchange. Returns the AES key encrypted for this session and logs IP/device. |
| POST | `/api/security/flag` | Signed in | The player reports rapid segment downloading. |
| GET | `/api/admin/videos` | Admin | Every video, including processing and unpublished ones. |
| POST | `/api/admin/videos/upload-url` | Admin | Creates the video as `PROCESSING` and returns a presigned S3 upload URL. |
| PATCH | `/api/admin/videos/:id` | Admin | Edit title, description, thumbnail, published. |
| DELETE | `/api/admin/videos/:id` | Admin | Delete a video (database row only; the S3 files stay). |
| POST | `/api/admin/upload-image` | Admin | Thumbnail upload, resized and converted to WebP. |
| POST | `/api/admin/videos/complete` | Lambda | Callback after transcoding. Stores key, IV and playlist, marks the video `READY`. |
| GET | `/api/admin/users` | Admin | Paginated users with security flags and access history. |

Admins are the Google accounts listed in `ADMIN_EMAILS`. The Lambda authenticates with `ADMIN_SERVICE_TOKEN`.

---

## 🛠️ Tech stack

- **Frontend**: Next.js 16, TypeScript, Tailwind CSS, hls.js, Web Workers, NextAuth (Google).
- **Backend**: Node.js, Express 5, Prisma, PostgreSQL (Neon).
- **AWS**: Lambda + FFmpeg layer (transcode and encrypt), S3 (raw and processed buckets), CloudFront (signed delivery).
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

### Deploying the Lambda

`apps/video-processor/dist.zip` is the bundle to upload. To rebuild it, bundle the handler and zip it so that `index.js` sits at the root of the archive:

```bash
cd apps/video-processor && npm run build && (cd dist && zip -X ../dist.zip index.js)
```

---

Developed by [Amber Bisht](https://github.com/Amber-bisht)
