import crypto from 'crypto';
import { InvocationType, InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { AI_SERVICE_URL, LAMBDA_FUNCTION_NAME, PUBLIC_API_URL, WEBHOOK_SECRET } from '../config';
import { prisma } from '../db';
import { sealKey } from './keyvault';

export const QUALITIES = ['1080p', '480p'];

const lambda = new LambdaClient({
    region: process.env.AWS_REGION || 'ap-southeast-2',
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || ''
    }
});

export async function wakeAIService(): Promise<void> {
    try {
        await fetch(`${AI_SERVICE_URL}/api/ai/internal/wake`, {
            method: 'POST',
            headers: { 'x-internal-secret': WEBHOOK_SECRET },
            signal: AbortSignal.timeout(5000)
        });
    } catch (error) {
        console.warn('Could not wake ai-service (DB polling fallback remains active):', error instanceof Error ? error.message : error);
    }
}

export async function finalizeTranscodeSuccess(params: {
    videoId: string;
    playlistKey: string;
    audioKey?: string | null;
    iv?: string | null;
    qualities?: string[];
}): Promise<void> {
    const { videoId, playlistKey, audioKey = null, iv, qualities } = params;

    await prisma.$transaction([
        prisma.video.update({
            where: { id: videoId },
            data: {
                status: 'READY',
                processingError: null,
                videoUrl: playlistKey,
                ...(audioKey !== undefined ? { audioKey } : {}),
                ...(iv !== undefined ? { iv } : {}),
                ...(qualities?.length ? { qualities } : {}),
                aiStatus: 'PENDING',
                aiError: null
            }
        }),
        prisma.aIJob.upsert({
            where: { videoId },
            create: { videoId, status: 'PENDING', attempts: 0, error: null },
            update: { status: 'PENDING', attempts: 0, lockedAt: null, error: null }
        })
    ]);

    await wakeAIService();
}

export async function finalizeTranscodeFailure(videoId: string, errorMessage: string): Promise<void> {
    await prisma.video.update({
        where: { id: videoId },
        data: {
            status: 'FAILED',
            processingError: errorMessage
        }
    });
}

const isPublicHttpsCallback = (baseUrl: string): boolean =>
    /^https:\/\//i.test(baseUrl) && !/localhost|127\.0\.0\.1/i.test(baseUrl);

/**
 * Invokes the `apps/video-processor` AWS Lambda for single-pass AES-128 HLS (1080p + 480p)
 * and 16kHz MP3 audio extraction. Uses async Event + HMAC webhook when PUBLIC_API_URL is
 * public HTTPS, or detached RequestResponse during local dev.
 */
export async function startVideoProcessing(videoId: string, sourceKey: string) {
    if (!LAMBDA_FUNCTION_NAME) {
        throw new Error('LAMBDA_FUNCTION_NAME is not configured');
    }

    const encryptionKeyHex = crypto.randomBytes(16).toString('hex');
    const ivHex = crypto.randomBytes(16).toString('hex');
    const playlistKey = `videos/${videoId}/hls/master.m3u8`;
    const useAsyncWebhook = isPublicHttpsCallback(PUBLIC_API_URL);

    const payload = {
        videoId,
        sourceKey,
        encryptionKeyHex,
        ivHex,
        rawBucket: process.env.S3_BUCKET_RAW,
        publicBucket: process.env.S3_BUCKET_PUBLIC,
        ...(useAsyncWebhook ? { callbackUrl: `${PUBLIC_API_URL}/api/webhooks/transcode` } : {})
    };

    let jobId: string;
    if (useAsyncWebhook) {
        await lambda.send(
            new InvokeCommand({
                FunctionName: LAMBDA_FUNCTION_NAME,
                InvocationType: InvocationType.Event,
                Payload: Buffer.from(JSON.stringify(payload))
            })
        );
        jobId = `lambda:async:${Date.now()}`;
    } else {
        jobId = `lambda:sync:${Date.now()}`;
        void (async () => {
            try {
                const resp = await lambda.send(
                    new InvokeCommand({
                        FunctionName: LAMBDA_FUNCTION_NAME,
                        InvocationType: InvocationType.RequestResponse,
                        Payload: Buffer.from(JSON.stringify(payload))
                    })
                );
                const raw = resp.Payload ? Buffer.from(resp.Payload).toString('utf8') : '{}';
                const parsed = JSON.parse(raw) as {
                    statusCode?: number;
                    error?: string;
                    errorMessage?: string;
                    result?: { playlistKey: string; audioKey: string | null; iv: string | null; qualities: string[] };
                };
                if (resp.FunctionError || parsed.statusCode !== 200 || !parsed.result) {
                    throw new Error(parsed.error || parsed.errorMessage || 'Lambda video processing failed');
                }
                await finalizeTranscodeSuccess({
                    videoId,
                    playlistKey: parsed.result.playlistKey,
                    audioKey: parsed.result.audioKey,
                    iv: parsed.result.iv,
                    qualities: parsed.result.qualities
                });
            } catch (error) {
                const msg = error instanceof Error ? error.message : 'Lambda invocation failed';
                console.error(`Lambda processing failed for video ${videoId}:`, error);
                await finalizeTranscodeFailure(videoId, msg).catch(() => {});
            }
        })();
    }

    return {
        jobId,
        playlistKey,
        sealedEncryptionKey: sealKey(encryptionKeyHex),
        iv: ivHex,
        qualities: QUALITIES
    };
}
