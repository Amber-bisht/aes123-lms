
import crypto from 'crypto';
import { MediaConvertClient, CreateJobCommand, GetJobCommand, type Output } from '@aws-sdk/client-mediaconvert';

// The regional endpoint is used by default; account-specific endpoints are no longer needed
const client = new MediaConvertClient({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || ''
    }
});

// The only two renditions the site serves. Width follows the source aspect ratio.
const RENDITIONS = [
    { name: '1080p', height: 1080, quality: 8, maxBitrate: 5_000_000 },
    { name: '480p', height: 480, quality: 7, maxBitrate: 1_500_000 }
];

export const QUALITIES = RENDITIONS.map(rendition => rendition.name);

// One H.264 (+ AAC) rendition, muxed into .ts segments
const rendition = ({ name, height, quality, maxBitrate }: (typeof RENDITIONS)[number], audio: boolean): Output => ({
    NameModifier: `_${name}`,
    ContainerSettings: { Container: 'M3U8', M3u8Settings: {} },
    OutputSettings: { HlsSettings: {} },
    VideoDescription: {
        Height: height,
        CodecSettings: {
            Codec: 'H_264',
            H264Settings: {
                // Quality-defined variable bitrate: bits are spent only where the picture needs them, up to MaxBitrate.
                // Single pass on purpose: multi-pass (and a max *average* bitrate) is billed at the Professional tier.
                RateControlMode: 'QVBR',
                QvbrSettings: { QvbrQualityLevel: quality },
                MaxBitrate: maxBitrate,
                QualityTuningLevel: 'SINGLE_PASS_HQ'
            }
        }
    },
    ...(audio && {
        AudioDescriptions: [
            {
                AudioSourceName: 'Audio Selector 1',
                CodecSettings: {
                    Codec: 'AAC',
                    AacSettings: { Bitrate: 128000, CodingMode: 'CODING_MODE_2_0', SampleRate: 48000 }
                }
            }
        ]
    })
});

/**
 * Submits a MediaConvert job that turns one raw upload into AES-128 encrypted HLS.
 * The key is generated here and handed to MediaConvert as a static key. After that it
 * exists only in this API's database (encrypted) and reaches players wrapped, through the handshake.
 * Each segment is encrypted with its own IV, its sequence number, which is the HLS default.
 *
 * Output layout in the public bucket:
 *   videos/<id>/hls/master.m3u8, master_1080p.m3u8, master_480p.m3u8, master_<quality>_00001.ts ...
 *
 * `audio: false` builds video-only outputs, for sources that have no audio track.
 */
export const startTranscode = async (videoId: string, sourceKey: string, { audio = true } = {}) => {
    const role = process.env.MEDIACONVERT_ROLE_ARN;
    if (!role) throw new Error('MEDIACONVERT_ROLE_ARN is not set');

    const encryptionKey = crypto.randomBytes(16).toString('hex');
    const outputPrefix = `videos/${videoId}/hls/master`;

    const { Job } = await client.send(new CreateJobCommand({
        Role: role,
        UserMetadata: { videoId, audio: audio ? 'yes' : 'no' },
        Settings: {
            TimecodeConfig: { Source: 'ZEROBASED' },
            Inputs: [
                {
                    FileInput: `s3://${process.env.S3_BUCKET_RAW}/${sourceKey}`,
                    TimecodeSource: 'ZEROBASED',
                    // Phone recordings carry their orientation as metadata
                    VideoSelector: { Rotate: 'AUTO' },
                    ...(audio && { AudioSelectors: { 'Audio Selector 1': { DefaultSelection: 'DEFAULT' } } })
                }
            ],
            OutputGroups: [
                {
                    Name: 'HLS',
                    OutputGroupSettings: {
                        Type: 'HLS_GROUP_SETTINGS',
                        HlsGroupSettings: {
                            Destination: `s3://${process.env.S3_BUCKET_PUBLIC}/${outputPrefix}`,
                            SegmentLength: 10,
                            MinSegmentLength: 0,
                            Encryption: {
                                Type: 'STATIC_KEY',
                                EncryptionMethod: 'AES128',
                                // No constant IV: MediaConvert uses each segment's sequence number,
                                // and the player works out the same value. Nothing to put in the playlist.
                                InitializationVectorInManifest: 'EXCLUDE',
                                StaticKeyProvider: {
                                    StaticKeyValue: encryptionKey,
                                    // Written into the playlist as the key URI. Nothing serves the key there:
                                    // the player strips the tag and gets the key from /api/videos/:id/handshake.
                                    Url: `https://key.invalid/${videoId}`
                                }
                            }
                        }
                    },
                    Outputs: RENDITIONS.map(item => rendition(item, audio))
                }
            ]
        }
    }));

    if (!Job?.Id) throw new Error('MediaConvert did not return a job id');

    return {
        jobId: Job.Id,
        encryptionKey,
        iv: null, // per-segment IVs (see above)
        playlistKey: `${outputPrefix}.m3u8`
    };
};

/** Current state of a job: SUBMITTED, PROGRESSING, COMPLETE, CANCELED or ERROR. */
export const getTranscodeJob = async (jobId: string) => {
    const { Job } = await client.send(new GetJobCommand({ Id: jobId }));

    return {
        status: Job?.Status,
        percent: Job?.JobPercentComplete,
        error: Job?.ErrorMessage,
        errorCode: Job?.ErrorCode,
        // Whether this attempt asked for audio outputs (see startTranscode)
        withAudio: Job?.UserMetadata?.audio !== 'no'
    };
};
