import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { WEBHOOK_SECRET } from '../config';
import { finalizeTranscodeFailure, finalizeTranscodeSuccess } from '../services/transcoder';

const router = Router();

const verifyWebhookSignature = (rawBody: Buffer | undefined, body: unknown, signatureHeader: unknown): boolean => {
    if (typeof signatureHeader !== 'string' || !signatureHeader) return false;
    const payload = rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    const expected = crypto
        .createHmac('sha256', WEBHOOK_SECRET)
        .update(payload)
        .digest('hex');

    const a = Buffer.from(signatureHeader);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// POST /api/webhooks/transcode - HMAC-signed callback from apps/video-processor Lambda
router.post('/transcode', async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!verifyWebhookSignature(rawBody, req.body, req.headers['x-webhook-signature'])) {
        return res.status(403).json({ error: 'Invalid webhook signature' });
    }

    const { videoId, status, playlistKey, audioKey, iv, qualities, error } = req.body ?? {};
    if (typeof videoId !== 'string' || !videoId) {
        return res.status(400).json({ error: 'videoId is required' });
    }

    try {
        if (status === 'READY' && typeof playlistKey === 'string') {
            await finalizeTranscodeSuccess({
                videoId,
                playlistKey,
                audioKey: typeof audioKey === 'string' ? audioKey : null,
                iv: typeof iv === 'string' ? iv : null,
                qualities: Array.isArray(qualities) ? qualities.map(String) : undefined
            });
            return res.json({ ok: true });
        }

        if (status === 'FAILED') {
            await finalizeTranscodeFailure(
                videoId,
                typeof error === 'string' && error ? error : 'Lambda transcoding failed'
            );
            return res.json({ ok: true });
        }

        return res.status(400).json({ error: 'Invalid webhook status payload' });
    } catch (err) {
        console.error('Transcode webhook error:', err);
        res.status(500).json({ error: 'Failed to process transcode webhook' });
    }
});

export default router;
