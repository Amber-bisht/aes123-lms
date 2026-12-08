import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import authRoutes from './routes/auth';
import adminRoutes, { completeVideo } from './routes/admin';
import videoRoutes from './routes/videos';
import { authenticateJWT, requireAdmin } from './middleware/auth';

const app = express();
app.set('trust proxy', true); // Trust proxy headers for real client IP
const PORT = process.env.PORT || 5002;

app.use(cors({
    origin: [process.env.FRONTEND_URL || 'http://localhost:3000', 'https://lms.amberbisht.me'],
    credentials: true
}));
app.use(express.json());

app.use('/api/auth', authRoutes);   // POST /api/auth/google
app.use('/api/admin', adminRoutes); // videos, thumbnails, users (admin only)
app.use('/api', videoRoutes);       // /api/videos, /api/videos/:id/play, /api/videos/:id/handshake, /api/security/flag

// Old callback path, still used by video-processor Lambdas deployed before the API was flattened.
// Delete this line once the Lambda has been redeployed.
app.post('/api/v1/lms/admin/videos/complete', authenticateJWT, requireAdmin, completeVideo);

app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'lms-service' });
});

app.listen(PORT, () => {
    console.log(`LMS service running on port ${PORT}`);
});
