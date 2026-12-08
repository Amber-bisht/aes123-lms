
import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import multer from 'multer';
import sharp from 'sharp';
import { prisma } from '../db';
import { authenticateJWT, requireAdmin } from '../middleware/auth';
import { generateUploadUrl, uploadToS3 } from '../services/s3';
import { extractKey, signThumbnail } from '../services/cloudfront';

const router = Router();

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB is plenty for a thumbnail
    fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith('image/'))
});

// Everything here is admin only (the Lambda authenticates with ADMIN_SERVICE_TOKEN)
router.use(authenticateJWT);
router.use(requireAdmin);

// What the admin UI sees. The AES key and IV never leave the server through this API.
const videoFields = {
    id: true,
    title: true,
    description: true,
    thumbnailUrl: true,
    qualities: true,
    status: true,
    published: true,
    createdAt: true,
    updatedAt: true
} satisfies Prisma.VideoSelect;

type AdminVideo = Prisma.VideoGetPayload<{ select: typeof videoFields }>;

const present = (video: AdminVideo) => ({
    ...video,
    thumbnailUrl: signThumbnail(video.thumbnailUrl)
});

const isNotFound = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

// GET /api/admin/videos - every video, including ones still processing or unpublished
router.get('/videos', async (_req: Request, res: Response) => {
    try {
        const videos = await prisma.video.findMany({
            select: videoFields,
            orderBy: { createdAt: 'desc' }
        });
        res.json(videos.map(present));
    } catch (error) {
        console.error('Fetch Videos Error:', error);
        res.status(500).json({ error: 'Failed to fetch videos' });
    }
});

// POST /api/admin/videos/upload-url - start an upload.
// Creates the video as PROCESSING and returns a presigned S3 URL for the raw file.
// The S3 upload triggers the Lambda, which calls /videos/complete when it is done.
router.post('/videos/upload-url', async (req: Request, res: Response) => {
    const { filename, contentType, title } = req.body ?? {};

    if (typeof filename !== 'string' || !filename.trim()) {
        return res.status(400).json({ error: 'filename is required' });
    }
    if (typeof contentType !== 'string' || !contentType.startsWith('video/')) {
        return res.status(400).json({ error: 'contentType must be a video type' });
    }

    const id = uuidv4();
    const ext = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1].toLowerCase() || 'mp4';
    // The Lambda reads the video id back out of this key, and its S3 trigger watches this prefix
    const key = `lecture-videos/${id}.${ext}`;
    const cleanTitle =
        (typeof title === 'string' && title.trim()) || filename.replace(/\.[^.]+$/, '').trim() || 'Untitled video';

    try {
        const url = await generateUploadUrl(key, contentType, process.env.S3_BUCKET_RAW);
        const video = await prisma.video.create({
            data: { id, title: cleanTitle },
            select: videoFields
        });
        res.json({ url, key, video: present(video) });
    } catch (error) {
        console.error('Upload URL Error:', error);
        res.status(500).json({ error: 'Failed to generate upload URL' });
    }
});

// POST /api/admin/videos/complete - Lambda callback once a video is transcoded and encrypted
export const completeVideo = async (req: Request, res: Response) => {
    const { videoId, name, videoUrl, encryptionKey, iv, qualities } = req.body ?? {};

    if (typeof videoUrl !== 'string' || typeof encryptionKey !== 'string' || typeof iv !== 'string') {
        return res.status(400).json({ error: 'videoUrl, encryptionKey and iv are required' });
    }

    const id = typeof videoId === 'string' && videoId ? videoId : uuidv4();
    const processed = {
        videoUrl,
        encryptionKey,
        iv,
        qualities: Array.isArray(qualities) ? qualities.map(String) : [],
        status: 'READY' as const
    };

    try {
        // The row normally exists already (created by /videos/upload-url) and keeps its title.
        // A file dropped into the bucket by hand gets a new, unpublished row instead.
        const video = await prisma.video.upsert({
            where: { id },
            update: processed,
            create: {
                id,
                title: (typeof name === 'string' && name.trim()) || 'Untitled video',
                ...processed
            },
            select: videoFields
        });
        res.json(present(video));
    } catch (error) {
        console.error('Video Complete Error:', error);
        res.status(500).json({ error: 'Failed to record processed video' });
    }
};
router.post('/videos/complete', completeVideo);

// PATCH /api/admin/videos/:id - edit title, description, thumbnail or published state
router.patch('/videos/:id', async (req: Request, res: Response) => {
    const { title, description, thumbnailUrl, published } = req.body ?? {};
    const data: Prisma.VideoUpdateInput = {};

    if (title !== undefined) {
        if (typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ error: 'title cannot be empty' });
        }
        data.title = title.trim();
    }
    if (description !== undefined) {
        data.description = typeof description === 'string' && description.trim() ? description : null;
    }
    if (thumbnailUrl !== undefined) {
        // Stored as an S3 key so it can always be re-signed
        data.thumbnailUrl = typeof thumbnailUrl === 'string' && thumbnailUrl ? extractKey(thumbnailUrl) : null;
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

    const key = `thumbnails/${uuidv4()}.webp`;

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
                            city: true,
                            country: true,
                            deviceFingerprint: true,
                            lastSeen: true
                        },
                        orderBy: { lastSeen: 'desc' },
                        take: 5 // Latest 5 only
                    },
                    flags: {
                        orderBy: { createdAt: 'desc' }
                    }
                },
                orderBy: { createdAt: 'desc' }
            }),
            prisma.user.count()
        ]);

        res.json({
            data: users,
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
