import path from 'path';
import dotenv from 'dotenv';

// Load local app .env first, then fall back to monorepo root .env for local dev convenience
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import express from 'express';
import { PORT } from './config';
import { ensurePgVector } from './db';
import aiRoutes from './routes/ai';
import { startAIWorker } from './worker/processor';

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.use('/api/ai', aiRoutes);

app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'ai-service' });
});

async function bootstrap() {
    await ensurePgVector();
    app.listen(PORT, () => {
        console.log(`AI service running internally on port ${PORT}`);
    });
    startAIWorker();
}

bootstrap().catch(error => {
    console.error('Failed to start AI service:', error);
    process.exit(1);
});
