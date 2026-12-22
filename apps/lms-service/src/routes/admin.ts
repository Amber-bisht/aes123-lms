
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import sharp from 'sharp';
import { prisma } from '../db';
import { authenticateJWT, requireAdmin } from '../middleware/auth';
import { generateUploadUrl, uploadToS3 } from '../services/s3';
import { extractKey, signThumbnail } from '../services/cloudfront';
import { startVideoProcessing } from '../services/transcoder';

const router = Router();

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB is plenty for a thumbnail
    fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith('image/'))
});

// Everything here is admin only
router.use(authenticateJWT);
router.use(requireAdmin);

// What the admin UI sees. The AES key and IV never leave the server through this API.
const videoFields = {
    id: true,
    slug: true,
    title: true,
    description: true,
    thumbnailUrl: true,
    qualities: true,
    status: true,
    published: true,
    jobId: true,
    processingError: true,
    aiStatus: true,
    aiError: true,
    createdAt: true,
    updatedAt: true
} satisfies Prisma.VideoSelect;

const RESERVED_SLUGS = new Set(['admin', 'api', 'auth', 'login', 'robots.txt', 'sitemap.xml', 'health']);

const toSlug = (raw: string): string => {
    const cleaned = raw
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return cleaned || 'video';
};

const generateUniqueSlug = async (rawTitle: string, excludeId?: string): Promise<string> => {
    let base = toSlug(rawTitle);
    if (RESERVED_SLUGS.has(base)) base = `${base}-video`;

    let candidate = base;
    for (let suffix = 2; suffix < 100; suffix++) {
        const existing = await prisma.video.findFirst({
            where: { slug: candidate, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
            select: { id: true }
        });
        if (!existing) return candidate;
        candidate = `${base}-${suffix}`;
    }
    return `${base}-${crypto.randomBytes(3).toString('hex')}`;
};

type AdminVideo = Prisma.VideoGetPayload<{ select: typeof videoFields }>;

// `progress` is MediaConvert's estimate (0-100) while a job is running
const present = (video: AdminVideo, progress?: number) => ({
    ...video,
    thumbnailUrl: signThumbnail(video.thumbnailUrl),
    progress: progress ?? null
});

const isNotFound = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

// Hands a raw upload to the AWS Lambda video-processor
const submitTranscode = async (id: string, sourceKey: string) => {
    const job = await startVideoProcessing(id, sourceKey);

    return prisma.video.update({
        where: { id },
        data: {
            status: 'PROCESSING',
            jobId: job.jobId,
            processingError: null,
            videoUrl: job.playlistKey,
            // Stored encrypted; only the handshake route ever opens it
            encryptionKey: job.sealedEncryptionKey,
            iv: job.iv,
            qualities: job.qualities
        },
        select: videoFields
    });
};

// GET /api/admin/videos - every video, including ones still processing or unpublished
router.get('/videos', async (_req: Request, res: Response) => {
    try {
        const videos = await prisma.video.findMany({
            select: videoFields,
            orderBy: { createdAt: 'desc' }
        });
        res.json(videos.map(video => present(video)));
    } catch (error) {
        console.error('Fetch Videos Error:', error);
        res.status(500).json({ error: 'Failed to fetch videos' });
    }
});

// POST /api/admin/videos/upload-url - step 1 of an upload.
// Creates the video as PROCESSING and returns a presigned S3 URL for the raw file.
// When the browser has finished the upload it calls /videos/:id/process.
router.post('/videos/upload-url', async (req: Request, res: Response) => {
    const { filename, contentType, title } = req.body ?? {};

    if (typeof filename !== 'string' || !filename.trim()) {
        return res.status(400).json({ error: 'filename is required' });
    }
    if (typeof contentType !== 'string' || !contentType.startsWith('video/')) {
        return res.status(400).json({ error: 'contentType must be a video type' });
    }

    const id = crypto.randomUUID();
    const ext = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1].toLowerCase() || 'mp4';
    const key = `uploads/${id}.${ext}`;
    const cleanTitle =
        (typeof title === 'string' && title.trim()) || filename.replace(/\.[^.]+$/, '').trim() || 'Untitled video';

    try {
        const url = await generateUploadUrl(key, contentType, process.env.S3_BUCKET_RAW);
        const slug = await generateUniqueSlug(cleanTitle);
        const video = await prisma.video.create({
            data: { id, slug, title: cleanTitle, sourceKey: key },
            select: videoFields
        });
        res.json({ url, key, video: present(video) });
    } catch (error) {
        console.error('Upload URL Error:', error);
        res.status(500).json({ error: 'Failed to generate upload URL' });
    }
});

// POST /api/admin/videos/:id/process - step 2 of an upload: hand the raw file to MediaConvert.
// Also used to retry a video whose job failed.
router.post('/videos/:id/process', async (req: Request, res: Response) => {
    const id = String(req.params.id);

    try {
        const video = await prisma.video.findUnique({ where: { id } });
        if (!video) return res.status(404).json({ error: 'Video not found' });
        if (video.status === 'READY') return res.status(409).json({ error: 'Video is already processed' });
        if (!video.sourceKey) return res.status(409).json({ error: 'No uploaded file for this video' });

        // Already handed over (for example a double click): report the job that is running
        if (video.status === 'PROCESSING' && video.jobId) {
            const current = await prisma.video.findUniqueOrThrow({ where: { id }, select: videoFields });
            return res.json(present(current));
        }

        try {
            res.json(present(await submitTranscode(id, video.sourceKey)));
        } catch (error: any) {
            // MediaConvert refused the job (permissions, missing role, bad input path...)
            console.error('Start Transcode Error:', error);
            const failed = await prisma.video.update({
                where: { id },
                data: {
                    status: 'FAILED',
                    jobId: null,
                    processingError: `Could not start MediaConvert job: ${error?.message || 'unknown error'}`
                },
                select: videoFields
            });
            res.status(502).json({ error: failed.processingError, video: present(failed) });
        }
    } catch (error) {
        console.error('Process Video Error:', error);
        res.status(500).json({ error: 'Failed to start processing' });
    }
});

// PATCH /api/admin/videos/:id - edit title, slug, description, thumbnail or published state
router.patch('/videos/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const { title, slug, description, thumbnailUrl, published } = req.body ?? {};
    const data: Prisma.VideoUpdateInput = {};

    if (title !== undefined) {
        if (typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ error: 'title cannot be empty' });
        }
        data.title = title.trim();
    }
    if (slug !== undefined) {
        if (typeof slug !== 'string' || !slug.trim()) {
            return res.status(400).json({ error: 'slug cannot be empty' });
        }
        const normalized = toSlug(slug);
        if (RESERVED_SLUGS.has(normalized)) {
            return res.status(400).json({ error: `Slug "${normalized}" is reserved` });
        }
        const taken = await prisma.video.findFirst({
            where: { slug: normalized, NOT: { id } },
            select: { id: true }
        });
        if (taken) {
            return res.status(409).json({ error: `Slug "${normalized}" is already in use` });
        }
        data.slug = normalized;
    }
    if (description !== undefined) {
        data.description = typeof description === 'string' && description.trim() ? description : null;
    }
    if (thumbnailUrl !== undefined) {
        // Stored as an S3 key so it can always be re-signed. Only images that came through
        // /upload-image are accepted, so this field can never point at another object.
        const key = typeof thumbnailUrl === 'string' && thumbnailUrl ? extractKey(thumbnailUrl) : null;
        if (key && !/^thumbnails\/[0-9a-f-]{36}\.webp$/.test(key)) {
            return res.status(400).json({ error: 'thumbnailUrl must be an image uploaded through /upload-image' });
        }
        data.thumbnailUrl = key;
    }
    if (published !== undefined) {
        data.published = Boolean(published);
    }

    try {
        const video = await prisma.video.update({
            where: { id: String(req.params.id) },
            data,
            select: videoFields
        });
        res.json(present(video));
    } catch (error) {
        if (isNotFound(error)) return res.status(404).json({ error: 'Video not found' });
        console.error('Update Video Error:', error);
        res.status(500).json({ error: 'Failed to update video' });
    }
});

// DELETE /api/admin/videos/:id - removes the database row (the files stay in S3)
router.delete('/videos/:id', async (req: Request, res: Response) => {
    try {
        await prisma.video.delete({ where: { id: String(req.params.id) } });
        res.json({ message: 'Video deleted' });
    } catch (error) {
        if (isNotFound(error)) return res.status(404).json({ error: 'Video not found' });
        console.error('Delete Video Error:', error);
        res.status(500).json({ error: 'Failed to delete video' });
    }
});

// POST /api/admin/upload-image - thumbnail upload. Resized, converted to WebP, stored in the public bucket.
router.post('/upload-image', upload.single('file'), async (req: Request, res: Response) => {
    if (!req.file) {
        return res.status(400).json({ error: 'An image file is required' });
    }

    const key = `thumbnails/${crypto.randomUUID()}.webp`;

    try {
        const optimized = await sharp(req.file.buffer)
            .resize({ width: 1200, withoutEnlargement: true })
            .webp({ quality: 80 })
            .toBuffer();

        await uploadToS3(optimized, key, 'image/webp', process.env.S3_BUCKET_PUBLIC);
        // `key` is what gets saved on the video; `imageUrl` is a signed URL for previewing it now
        res.json({ key, imageUrl: signThumbnail(key) });
    } catch (error) {
        console.error('Sharp/S3 Upload Error:', error);
        res.status(500).json({ error: 'Failed to process and upload image' });
    }
});

// GET /api/admin/users - users with their security flags and recent access history (paginated)
router.get('/users', async (req: Request, res: Response) => {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 100);
    const skip = (page - 1) * limit;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

    try {
        const [users, total] = await prisma.$transaction([
            prisma.user.findMany({
                skip,
                take: limit,
                include: {
                    ipLogs: {
                        select: {
                            ip: true,
                            userAgent: true,
                            deviceFingerprint: true,
                            lastSeen: true
                        },
                        orderBy: { lastSeen: 'desc' },
                        take: 5 // Latest 5 only
                    },
                    flags: {
                        orderBy: { createdAt: 'desc' },
                        take: 20
                    },
                    // Player sessions started in the last 24 hours (one key per session)
                    _count: {
                        select: { playbackEvents: { where: { type: 'KEY', createdAt: { gte: since } } } }
                    }
                },
                orderBy: { createdAt: 'desc' }
            }),
            prisma.user.count()
        ]);

        res.json({
            data: users.map(({ _count, ...user }) => ({ ...user, sessionsLast24h: _count.playbackEvents })),
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Fetch Users Error:', error);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});

export default router;
