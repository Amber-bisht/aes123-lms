import { Router, Request, Response } from 'express';
import { AI_SERVICE_URL } from '../config';

const router = Router();

/**
 * Forwards /api/ai/* requests internally to apps/ai-service, preserving Authorization headers
 * and query parameters so the AI microservice stays off the public network.
 */
router.use(async (req: Request, res: Response) => {
    const targetUrl = `${AI_SERVICE_URL}${req.originalUrl}`;
    const headers: Record<string, string> = {};

    if (typeof req.headers.authorization === 'string') {
        headers.Authorization = req.headers.authorization;
    }

    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
    if (hasBody) {
        headers['Content-Type'] = 'application/json';
    }

    try {
        const upstream = await fetch(targetUrl, {
            method: req.method,
            headers,
            body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
            signal: AbortSignal.timeout(120_000)
        });

        const contentType = upstream.headers.get('content-type') || '';
        const text = await upstream.text();

        res.status(upstream.status);
        if (contentType.includes('application/json')) {
            res.type('application/json').send(text);
        } else {
            res.send(text);
        }
    } catch (error) {
        console.error('AI Proxy Error:', error);
        res.status(502).json({ error: 'AI service is currently unavailable' });
    }
});

export default router;
