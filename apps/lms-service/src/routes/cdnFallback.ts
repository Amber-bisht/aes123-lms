import { Router, Request, Response } from 'express';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { verifySignedCdnQuery } from '../services/cloudfront';
import { clientIp } from '../services/playback';
import { getObjectFromS3 } from '../services/s3';

const router = Router();

/**
 * Signed S3 fallback endpoint (`GET /api/cdn/<s3Key>?scope=...&exp=...&sig=...`).
 * Active automatically whenever `NEXT_PUBLIC_CLOUDFRONT_URL` is not configured yet.
 */
router.get('/{*key}', async (req: Request, res: Response) => {
    const rawParam = req.params.key;
    const key = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam || '');

    if (!key || key.includes('..') || !verifySignedCdnQuery(key, req.query, clientIp(req))) {
        return res.status(403).json({ error: 'Invalid or expired media signature' });
    }

    try {
        const obj = await getObjectFromS3(key, process.env.S3_BUCKET_PUBLIC);
        if (!obj.Body) {
            return res.status(404).json({ error: 'Asset not found' });
        }

        if (obj.ContentType) res.setHeader('Content-Type', obj.ContentType);
        if (obj.ContentLength != null) res.setHeader('Content-Length', String(obj.ContentLength));
        res.setHeader('Cache-Control', 'private, max-age=300');

        const nodeStream =
            obj.Body instanceof Readable
                ? obj.Body
                : Readable.fromWeb(obj.Body.transformToWebStream() as unknown as Parameters<typeof Readable.fromWeb>[0]);

        await pipeline(nodeStream, res);
    } catch (error: unknown) {
        const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
        if (status === 404) return res.status(404).json({ error: 'Asset not found' });
        console.error('CDN fallback error:', error);
        if (!res.headersSent) res.status(500).json({ error: 'Failed to stream asset' });
    }
});

export default router;
