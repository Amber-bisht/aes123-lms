import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const execFileAsync = promisify(execFile);

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-2' });

const findBinary = (name: string): string => {
    for (const candidate of [`/opt/bin/${name}`, `/opt/${name}`, `/usr/local/bin/${name}`, `/opt/homebrew/bin/${name}`]) {
        if (fs.existsSync(candidate)) return candidate;
    }
    return name;
};

const FFMPEG = findBinary('ffmpeg');

export interface ProcessVideoInput {
    videoId: string;
    sourceKey: string;
    encryptionKeyHex?: string;
    ivHex?: string;
    rawBucket?: string;
    publicBucket?: string;
}

export interface ProcessVideoOutput {
    videoId: string;
    playlistKey: string;
    audioKey: string | null;
    encryptionKeyHex: string;
    iv: string;
    qualities: string[];
}

const probeVideo = async (filePath: string): Promise<{ hasAudio: boolean }> => {
    try {
        await execFileAsync(FFMPEG, ['-i', filePath]);
        return { hasAudio: false };
    } catch (error: unknown) {
        // `ffmpeg -i <input>` exits non-zero when no output file is given and prints stream info to stderr
        const stderr = String((error as { stderr?: string })?.stderr ?? '');
        return { hasAudio: /Stream #\d+:\d+.*Audio:/i.test(stderr) };
    }
};

const contentTypeForFile = (fileName: string): string => {
    if (fileName.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
    if (fileName.endsWith('.ts')) return 'video/mp2t';
    if (fileName.endsWith('.mp3')) return 'audio/mpeg';
    return 'application/octet-stream';
};

/**
 * Single-pass video + audio processor:
 * 1. Downloads raw video from S3_BUCKET_RAW.
 * 2. Transcodes 1080p + 480p AES-128 encrypted HLS (10s segments, sequence-number IVs) to S3_BUCKET_PUBLIC.
 * 3. Extracts lightweight mono 16kHz 64kbps MP3 audio to S3_BUCKET_RAW (`audio/<id>/audio.mp3`) for Whisper ASR.
 */
export async function processVideo(input: ProcessVideoInput): Promise<ProcessVideoOutput> {
    const rawBucket = input.rawBucket || process.env.S3_BUCKET_RAW;
    const publicBucket = input.publicBucket || process.env.S3_BUCKET_PUBLIC;
    if (!rawBucket || !publicBucket) {
        throw new Error('S3_BUCKET_RAW and S3_BUCKET_PUBLIC must be set');
    }

    const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), `proc-${input.videoId}-`));
    try {
        const ext = path.extname(input.sourceKey) || '.mp4';
        const inputPath = path.join(workDir, `input${ext}`);
        const hlsDir = path.join(workDir, 'hls');
        await fs.promises.mkdir(hlsDir, { recursive: true });

        // 1. Download source video from raw bucket
        const obj = await s3.send(new GetObjectCommand({ Bucket: rawBucket, Key: input.sourceKey }));
        if (!obj.Body) throw new Error(`Empty S3 body for ${input.sourceKey}`);
        await pipeline(obj.Body as NodeJS.ReadableStream, fs.createWriteStream(inputPath));

        const { hasAudio } = await probeVideo(inputPath);

        // 2. Write AES-128 key + keyinfo with explicit random 16-byte IV (stored on Video.iv for decryption.worker.js)
        const encryptionKeyHex = input.encryptionKeyHex || crypto.randomBytes(16).toString('hex');
        const ivHex = input.ivHex || crypto.randomBytes(16).toString('hex');
        const keyPath = path.join(workDir, 'enc.key');
        const keyInfoPath = path.join(workDir, 'enc.keyinfo');
        await fs.promises.writeFile(keyPath, Buffer.from(encryptionKeyHex, 'hex'));
        await fs.promises.writeFile(keyInfoPath, `https://key.invalid/${input.videoId}\n${keyPath}\n${ivHex}\n`);

        const audioOutPath = path.join(workDir, 'audio.mp3');
        const playlist1080 = path.join(hlsDir, 'master_1080p.m3u8');
        const playlist480 = path.join(hlsDir, 'master_480p.m3u8');

        const buildHlsArgs = (
            height: number,
            videoBitrate: string,
            maxrate: string,
            bufsize: string,
            segmentPattern: string,
            playlistPath: string
        ): string[] => [
            '-map',
            '0:v:0',
            ...(hasAudio ? ['-map', '0:a:0'] : []),
            '-vf',
            `scale=-2:'min(${height},ih)'`,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-profile:v',
            'high',
            '-pix_fmt',
            'yuv420p',
            '-g',
            '60',
            '-keyint_min',
            '60',
            '-sc_threshold',
            '0',
            '-b:v',
            videoBitrate,
            '-maxrate',
            maxrate,
            '-bufsize',
            bufsize,
            ...(hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000'] : ['-an']),
            '-f',
            'hls',
            '-hls_time',
            '10',
            '-hls_list_size',
            '0',
            '-hls_playlist_type',
            'vod',
            '-start_number',
            '0',
            '-hls_key_info_file',
            keyInfoPath,
            '-hls_segment_filename',
            path.join(hlsDir, segmentPattern),
            playlistPath
        ];

        const args: string[] = [
            '-y',
            '-i',
            inputPath,
            ...buildHlsArgs(1080, '4000k', '5000k', '8000k', 'master_1080p_%05d.ts', playlist1080),
            ...buildHlsArgs(480, '1200k', '1500k', '2400k', 'master_480p_%05d.ts', playlist480),
            ...(hasAudio
                ? ['-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', audioOutPath]
                : [])
        ];

        await execFileAsync(FFMPEG, args, { maxBuffer: 10 * 1024 * 1024 });

        // 3. Write master HLS playlist referencing both variants
        const masterLines = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080',
            'master_1080p.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480',
            'master_480p.m3u8',
            ''
        ].join('\n');
        await fs.promises.writeFile(path.join(hlsDir, 'master.m3u8'), masterLines);

        // 4. Upload encrypted HLS files to S3_BUCKET_PUBLIC
        const hlsPrefix = `videos/${input.videoId}/hls`;
        const files = await fs.promises.readdir(hlsDir);
        const batchSize = 8;
        for (let i = 0; i < files.length; i += batchSize) {
            const batch = files.slice(i, i + batchSize);
            await Promise.all(
                batch.map(async fileName => {
                    const body = await fs.promises.readFile(path.join(hlsDir, fileName));
                    await s3.send(
                        new PutObjectCommand({
                            Bucket: publicBucket,
                            Key: `${hlsPrefix}/${fileName}`,
                            Body: body,
                            ContentType: contentTypeForFile(fileName)
                        })
                    );
                })
            );
        }

        // 5. Upload lightweight MP3 to S3_BUCKET_RAW so ai-service skips downloading the raw video
        let audioKey: string | null = null;
        if (hasAudio && fs.existsSync(audioOutPath)) {
            audioKey = `audio/${input.videoId}/audio.mp3`;
            const audioBody = await fs.promises.readFile(audioOutPath);
            await s3.send(
                new PutObjectCommand({
                    Bucket: rawBucket,
                    Key: audioKey,
                    Body: audioBody,
                    ContentType: 'audio/mpeg'
                })
            );
        }

        return {
            videoId: input.videoId,
            playlistKey: `${hlsPrefix}/master.m3u8`,
            audioKey,
            encryptionKeyHex,
            iv: ivHex,
            qualities: ['1080p', '480p']
        };
    } finally {
        await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}
