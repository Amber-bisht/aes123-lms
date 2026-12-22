
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const s3 = new S3Client({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || ''
    }
});

/** Presigned PUT URL so the browser can upload straight to S3 (valid for 1 hour). */
export const generateUploadUrl = async (key: string, contentType: string, bucket?: string) => {
    const command = new PutObjectCommand({
        Bucket: bucket || process.env.S3_BUCKET_RAW,
        Key: key,
        ContentType: contentType
    });

    return getSignedUrl(s3, command, { expiresIn: 3600 });
};

export const uploadToS3 = async (buffer: Buffer, key: string, contentType: string, bucket?: string) => {
    await s3.send(new PutObjectCommand({
        Bucket: bucket || process.env.S3_BUCKET_RAW,
        Key: key,
        Body: buffer,
        ContentType: contentType
    }));
};

export const getObjectFromS3 = (key: string, bucket?: string) =>
    s3.send(new GetObjectCommand({
        Bucket: bucket || process.env.S3_BUCKET_PUBLIC,
        Key: key
    }));
