
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../db';
import { authenticateJWT, AuthRequest } from '../middleware/auth';
import { extractKey, getSignedVideoUrl, signThumbnail } from '../services/cloudfront';

const router = Router();

// GET /api/videos - public catalogue.
// Metadata only: the playlist URL and the keys are never part of this response.
router.get('/videos', async (_req: Request, res: Response) => {
    try {
        const videos = await prisma.video.findMany({
            where: { published: true, status: 'READY' },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                title: true,
                description: true,
                thumbnailUrl: true,
                qualities: true,
                createdAt: true
            }
        });

        res.json(videos.map(video => ({
            ...video,
            thumbnailUrl: signThumbnail(video.thumbnailUrl)
        })));
    } catch (error) {
        console.error('List Videos Error:', error);
        res.status(500).json({ error: 'Failed to fetch videos' });
    }
});

// Any signed-in user can play a published video. Admins can also preview unpublished ones.
const findPlayableVideo = (id: string, user: AuthRequest['user']) =>
    prisma.video.findFirst({
        where: {
            id,
            status: 'READY',
            ...(user?.role === 'ADMIN' ? {} : { published: true })
        }
    });

// GET /api/videos/:id/play - short-lived signed playlist URL
router.get('/videos/:id/play', authenticateJWT, async (req: AuthRequest, res: Response) => {
    try {
        const video = await findPlayableVideo(String(req.params.id), req.user);
        if (!video || !video.videoUrl) return res.status(404).json({ error: 'Video not found' });

        res.json({ videoUrl: getSignedVideoUrl(extractKey(video.videoUrl)) });
    } catch (error) {
        console.error('Play Error:', error);
        res.status(500).json({ error: 'Failed to fetch play information' });
    }
});

// Remembers which IPs and devices an account plays from, for the admin security table.
const logAccess = async (req: AuthRequest, userId: string) => {
    const ip = (
        req.headers['cf-connecting-ip'] ||
        req.headers['x-forwarded-for'] ||
        req.ip ||
        req.socket.remoteAddress ||
        'unknown'
    ).toString().split(',')[0].trim(); // First IP if it's a comma-separated list

    const userAgent = req.headers['user-agent'] || 'unknown';
    // Simple device fingerprint: hash of the User-Agent
    const deviceFingerprint = crypto.createHash('sha256').update(userAgent).digest('hex').slice(0, 16);

    // Geo-location from CloudFront headers, when present
    const city = req.headers['cloudfront-viewer-city']?.toString();
    const country = req.headers['cloudfront-viewer-country-name']?.toString();

    const id = `iplog_${userId}_${ip.replace(/[:.]/g, '_')}`;

    await prisma.iPLog.upsert({
        where: { id },
        update: { lastSeen: new Date(), userAgent, city, country, deviceFingerprint },
        create: { id, userId, ip, userAgent, city, country, deviceFingerprint }
    });
};

// POST /api/videos/:id/handshake - ECDH key exchange.
// The AES key for the video is returned encrypted with a secret only this browser session can derive.
router.post('/videos/:id/handshake', authenticateJWT, async (req: AuthRequest, res: Response) => {
    const { clientPublicKey } = req.body ?? {};

    if (typeof clientPublicKey !== 'string' || !/^[0-9a-f]+$/i.test(clientPublicKey)) {
        return res.status(400).json({ error: 'Client public key is required' });
    }

    try {
        const video = await findPlayableVideo(String(req.params.id), req.user);
        if (!video) return res.status(404).json({ error: 'Video not found' });
        if (!video.encryptionKey || !video.iv) {
            return res.status(404).json({ error: 'Encryption data missing' });
        }

        // 1. Server half of the ECDH exchange
        const serverECDH = crypto.createECDH('prime256v1');
        const serverPublicKey = serverECDH.generateKeys();

        let sharedSecret: Buffer;
        try {
            sharedSecret = serverECDH.computeSecret(Buffer.from(clientPublicKey, 'hex'));
        } catch {
            return res.status(400).json({ error: 'Invalid client public key' });
        }

        // 2. Log IP and device (never blocks playback)
        try {
            await logAccess(req, req.user.id);
        } catch (logError) {
            console.error('IP Logging Error (Non-fatal):', logError);
        }

        // 3. Derive a 256-bit key from the shared secret and encrypt the video key with it (AES-256-GCM)
        const vaultKey = crypto.createHash('sha256').update(sharedSecret).digest();
        const vaultIv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, vaultIv);

        const payload = JSON.stringify({ key: video.encryptionKey, iv: video.iv });
        let encryptedPackage = cipher.update(payload, 'utf8', 'hex');
        encryptedPackage += cipher.final('hex');

        res.json({
            serverPublicKey: serverPublicKey.toString('hex'),
            vaultIv: vaultIv.toString('hex'),
            authTag: cipher.getAuthTag().toString('hex'),
            encryptedPackage
        });
    } catch (error) {
        console.error('Handshake Error:', error);
        res.status(500).json({ error: 'Failed to perform secure handshake' });
    }
});

const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'];

// POST /api/security/flag - the player reports suspicious behaviour (e.g. rapid segment downloads)
router.post('/security/flag', authenticateJWT, async (req: AuthRequest, res: Response) => {
    const { type, severity, metadata } = req.body ?? {};

    if (typeof type !== 'string' || !type.trim() || type.length > 64) {
        return res.status(400).json({ error: 'Flag type is required' });
    }

    try {
        const flag = await prisma.securityFlag.create({
            data: {
                userId: req.user.id,
                type: type.trim(),
                severity: SEVERITIES.includes(severity) ? severity : 'MEDIUM',
                metadata: metadata && typeof metadata === 'object' ? metadata : {}
            }
        });
        res.json({ success: true, flagId: flag.id });
    } catch (error) {
        console.error('Security Flag Error:', error);
        res.status(500).json({ error: 'Failed to record security incident' });
    }
});

export default router;
