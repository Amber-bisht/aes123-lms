
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import net from 'net';
import { prisma } from '../db';
import { SIGNED_URL_BIND_IP, SIGNED_URL_TTL_SECONDS } from '../config';
import { authenticateJWT, AuthRequest } from '../middleware/auth';
import { handshakeLimit, playLimit } from '../middleware/limits';
import { extractKey, getSignedVideoUrl, signThumbnail } from '../services/cloudfront';
import { openKey } from '../services/keyvault';
import { allowKeyRequest, clientIp, recordKeyIssued, recordPlay } from '../services/playback';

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
                slug: true,
                title: true,
                description: true,
                thumbnailUrl: true,
                qualities: true,
                aiStatus: true,
                summary: true,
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

// GET /api/videos/:idOrSlug - public single-video metadata (no playlist URL or keys)
router.get('/videos/:idOrSlug', async (req: Request, res: Response) => {
    const key = String(req.params.idOrSlug);
    try {
        const video = await prisma.video.findFirst({
            where: {
                published: true,
                status: 'READY',
                OR: [{ id: key }, { slug: key }]
            },
            select: {
                id: true,
                slug: true,
                title: true,
                description: true,
                thumbnailUrl: true,
                qualities: true,
                aiStatus: true,
                summary: true,
                createdAt: true
            }
        });

        if (!video) return res.status(404).json({ error: 'Video not found' });

        res.json({
            ...video,
            thumbnailUrl: signThumbnail(video.thumbnailUrl)
        });
    } catch (error) {
        console.error('Get Video Error:', error);
        res.status(500).json({ error: 'Failed to fetch video' });
    }
});

// Any signed-in user can play a published video. Admins can also preview unpublished ones.
const findPlayableVideo = (idOrSlug: string, user: AuthRequest['user']) =>
    prisma.video.findFirst({
        where: {
            OR: [{ id: idOrSlug }, { slug: idOrSlug }],
            status: 'READY',
            ...(user?.role === 'ADMIN' ? {} : { published: true })
        }
    });

// GET /api/videos/:id/play - short-lived signed playlist URL.
// The player calls this once to start and again with ?renew=1 before the URL runs out.
router.get('/videos/:id/play', authenticateJWT, playLimit, async (req: AuthRequest, res: Response) => {
    try {
        const video = await findPlayableVideo(String(req.params.id), req.user);
        if (!video || !video.videoUrl) return res.status(404).json({ error: 'Video not found' });

        const ip = clientIp(req);
        if (req.query.renew !== '1') {
            recordPlay(req.user.id, video.id, ip).catch(error => console.error('Playback Log Error:', error));
        }

        res.json({
            videoUrl: getSignedVideoUrl(extractKey(video.videoUrl), {
                expiresIn: SIGNED_URL_TTL_SECONDS,
                folder: true,
                ip: SIGNED_URL_BIND_IP && net.isIPv4(ip) ? ip : undefined
            }),
            expiresIn: SIGNED_URL_TTL_SECONDS
        });
    } catch (error) {
        console.error('Play Error:', error);
        res.status(500).json({ error: 'Failed to fetch play information' });
    }
});

// POST /api/videos/:id/handshake - delivers the video key to one player session.
//
// The key is never sent in a readable form. Both sides do an ECDH exchange, derive a
// one-time wrapping key from it (HKDF), and the server sends the video key wrapped with
// that (AES-256-GCM). The player unwraps it inside the browser's crypto engine straight
// into a non-extractable key, so the raw key bytes are not on the wire and not visible
// to page scripts.
router.post('/videos/:id/handshake', authenticateJWT, handshakeLimit, async (req: AuthRequest, res: Response) => {
    const { clientPublicKey } = req.body ?? {};

    if (typeof clientPublicKey !== 'string' || !/^[0-9a-f]{1,200}$/i.test(clientPublicKey)) {
        return res.status(400).json({ error: 'Client public key is required' });
    }

    try {
        const video = await findPlayableVideo(String(req.params.id), req.user);
        if (!video) return res.status(404).json({ error: 'Video not found' });
        if (!video.encryptionKey) return res.status(404).json({ error: 'Encryption data missing' });

        // 1. Server half of the ECDH exchange
        const serverECDH = crypto.createECDH('prime256v1');
        const serverPublicKey = serverECDH.generateKeys();

        let sharedSecret: Buffer;
        try {
            sharedSecret = serverECDH.computeSecret(Buffer.from(clientPublicKey, 'hex'));
        } catch {
            return res.status(400).json({ error: 'Invalid client public key' });
        }

        // 2. Playback limits, counted on the server. Admins previewing their own uploads are exempt.
        const userId = req.user.id;
        if (req.user.role !== 'ADMIN' && !(await allowKeyRequest(userId, video.id, clientIp(req)))) {
            return res.status(429).json({ error: 'Too many playback requests for this account. Try again later.' });
        }
        await recordKeyIssued(req, userId, video.id);

        // 3. One-time wrapping key, bound to this video
        const salt = crypto.randomBytes(16);
        const wrappingKey = Buffer.from(
            crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(`lms-video-key:${video.id}`), 32)
        );

        // 4. Wrap the video key (ciphertext followed by the GCM tag, as WebCrypto expects)
        const wrapIv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', wrappingKey, wrapIv);
        const wrappedKey = Buffer.concat([cipher.update(openKey(video.encryptionKey)), cipher.final(), cipher.getAuthTag()]);

        res.json({
            serverPublicKey: serverPublicKey.toString('hex'),
            salt: salt.toString('hex'),
            wrapIv: wrapIv.toString('hex'),
            wrappedKey: wrappedKey.toString('hex'),
            // Older videos use one IV for every segment (it is also in their playlist, so it is not a secret).
            // Null means the HLS default: each segment's IV is its sequence number.
            iv: video.iv
        });
    } catch (error) {
        console.error('Handshake Error:', error);
        res.status(500).json({ error: 'Failed to perform secure handshake' });
    }
});

export default router;
