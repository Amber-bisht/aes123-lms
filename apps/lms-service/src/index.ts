import 'dotenv/config';
import express from 'express';
import cors from 'cors';

// Importing the config first makes the service refuse to start when a secret is missing
import { TRUST_PROXY_HOPS } from './config';
import authRoutes from './routes/auth';
import adminRoutes from './routes/admin';
import videoRoutes from './routes/videos';
import aiProxyRoutes from './routes/aiProxy';
import { apiLimit, signInLimit } from './middleware/limits';
import { sealStoredKeys } from './services/keyvault';
import { prunePlaybackEvents } from './services/playback';

const app = express();
const PORT = process.env.PORT || 5002;

app.disable('x-powered-by');
// Believe exactly as many X-Forwarded-For hops as there are proxies in front of this service.
// Anything a client adds to that header itself is ignored.
app.set('trust proxy', TRUST_PROXY_HOPS);

// This API only ever returns JSON to its own front end
app.use((_req, res, next) => {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store'
    });
    next();
});

app.use(cors({
    origin: [process.env.FRONTEND_URL || 'http://localhost:3000', 'https://lms.amberbisht.me']
}));
app.use(express.json({ limit: '100kb' }));

app.use('/api', apiLimit);
app.use('/api/auth', signInLimit, authRoutes); // POST /api/auth/google
app.use('/api/admin', adminRoutes);            // videos, thumbnails, users (admin only)
app.use('/api/ai', aiProxyRoutes);             // internal proxy -> apps/ai-service
app.use('/api', videoRoutes);                  // /api/videos, /api/videos/:id/play, /api/videos/:id/handshake

app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'lms-service' });
});

app.listen(PORT, () => {
    console.log(`LMS service running on port ${PORT}`);
});

// Housekeeping. Neither task is needed to serve requests, so a failure is only logged.
const housekeeping = () => {
    prunePlaybackEvents().catch(error => console.error('Playback log cleanup failed:', error));
};
sealStoredKeys().catch(error => console.error('Could not encrypt stored video keys:', error));
housekeeping();
setInterval(housekeeping, 24 * 60 * 60 * 1000).unref();
