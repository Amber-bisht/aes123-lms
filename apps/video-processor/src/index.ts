import crypto from 'crypto';
import { processVideo, ProcessVideoOutput } from './processor';

export interface LambdaTranscodeEvent {
    videoId: string;
    sourceKey: string;
    encryptionKeyHex?: string;
    ivHex?: string;
    rawBucket?: string;
    publicBucket?: string;
    callbackUrl?: string;
}

const signPayload = (body: string, secret: string): string =>
    crypto.createHmac('sha256', secret).update(body).digest('hex');

async function postWebhook(callbackUrl: string, payload: Record<string, unknown>) {
    const secret = process.env.WEBHOOK_SECRET || '';
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (secret) {
        headers['x-webhook-signature'] = signPayload(body, secret);
    }

    const res = await fetch(callbackUrl, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(15_000)
    });
    if (!res.ok) {
        throw new Error(`Webhook callback failed (${res.status}): ${await res.text()}`);
    }
}

export const handler = async (event: LambdaTranscodeEvent): Promise<{ statusCode: number; result?: ProcessVideoOutput; error?: string }> => {
    const { videoId, sourceKey, encryptionKeyHex, ivHex, rawBucket, publicBucket, callbackUrl } = event;
    if (!videoId || !sourceKey) {
        throw new Error('videoId and sourceKey are required');
    }

    try {
        const result = await processVideo({
            videoId,
            sourceKey,
            encryptionKeyHex,
            ivHex,
            rawBucket,
            publicBucket
        });

        if (callbackUrl) {
            await postWebhook(callbackUrl, {
                videoId,
                status: 'READY',
                playlistKey: result.playlistKey,
                audioKey: result.audioKey,
                iv: result.iv,
                qualities: result.qualities
            });
        }

        return { statusCode: 200, result };
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Transcoding failed';
        console.error('Lambda transcode error:', error);

        if (callbackUrl) {
            await postWebhook(callbackUrl, {
                videoId,
                status: 'FAILED',
                error: message
            }).catch(err => console.error('Failed to deliver error webhook:', err));
        }

        return { statusCode: 500, error: message };
    }
};
