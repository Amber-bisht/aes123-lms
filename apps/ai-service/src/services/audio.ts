import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

const execFileAsync = promisify(execFile);

const s3 = new S3Client({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || ''
    }
});

export interface AudioChunkFile {
    filePath: string;
    offsetSec: number;
}

const probeMedia = async (filePath: string): Promise<{ hasAudio: boolean; durationSec: number }> => {
    const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type',
        '-of',
        'json',
        filePath
    ]);
    const parsed = JSON.parse(stdout) as {
        format?: { duration?: string };
        streams?: Array<{ codec_type?: string }>;
    };
    const hasAudio = (parsed.streams ?? []).some(s => s.codec_type === 'audio');
    const durationSec = Number(parsed.format?.duration ?? 0) || 0;
    return { hasAudio, durationSec };
};

/**
 * Downloads the raw source video from S3_BUCKET_RAW and extracts mono 16kHz MP3 audio
 * split into <=10-minute chunks so every file stays well under Groq Whisper's upload limit
 * and distributes evenly across round-robin Groq keys.
 */
export async function extractAudioChunksFromS3(
    sourceKey: string
): Promise<{ chunks: AudioChunkFile[]; cleanup: () => Promise<void> }> {
    const bucket = process.env.S3_BUCKET_RAW;
    if (!bucket) {
        throw new Error('S3_BUCKET_RAW is not configured');
    }

    const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lms-ai-'));
    const cleanup = async () => {
        await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    };

    try {
        const ext = path.extname(sourceKey) || '.mp4';
        const inputPath = path.join(workDir, `source${ext}`);

        const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: sourceKey }));
        if (!obj.Body) {
            throw new Error(`Empty S3 body for ${sourceKey}`);
        }
        await pipeline(obj.Body as NodeJS.ReadableStream, fs.createWriteStream(inputPath));

        const { hasAudio } = await probeMedia(inputPath);
        if (!hasAudio) {
            return { chunks: [], cleanup };
        }

        const pattern = path.join(workDir, 'chunk_%03d.mp3');
        const isAlreadyMp3 = ext.toLowerCase() === '.mp3';
        await execFileAsync('ffmpeg', [
            '-y',
            '-i',
            inputPath,
            '-vn',
            ...(isAlreadyMp3 ? ['-c:a', 'copy'] : ['-ac', '1', '-ar', '16000', '-b:a', '64k']),
            '-f',
            'segment',
            '-segment_time',
            '600',
            '-reset_timestamps',
            '1',
            pattern
        ]);

        const names = (await fs.promises.readdir(workDir))
            .filter(name => /^chunk_\d{3}\.mp3$/.test(name))
            .sort();

        const chunks: AudioChunkFile[] = [];
        let offsetSec = 0;

        for (const name of names) {
            const filePath = path.join(workDir, name);
            const { durationSec } = await probeMedia(filePath);
            chunks.push({ filePath, offsetSec });
            offsetSec += durationSec;
        }

        return { chunks, cleanup };
    } catch (error) {
        await cleanup();
        throw error;
    }
}
