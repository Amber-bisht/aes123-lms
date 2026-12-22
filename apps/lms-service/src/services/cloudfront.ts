
import crypto from "crypto";
import { getSignedUrl } from "@aws-sdk/cloudfront-signer";
import { PUBLIC_API_URL, WEBHOOK_SECRET } from "../config";

const CLOUDFRONT_URL = process.env.NEXT_PUBLIC_CLOUDFRONT_URL;
const KEY_PAIR_ID = process.env.CLOUDFRONT_KEY_PAIR_ID;
const PRIVATE_KEY = process.env.CLOUDFRONT_PRIVATE_KEY; // Should be the Multi-line RSA Private Key

/**
 * Turns whatever is stored for an asset into its S3 key.
 * Accepts a bare key ("videos/<id>/master.m3u8"), a CloudFront URL (signed or not),
 * or an S3 URL in either path style or virtual-hosted style.
 */
export const extractKey = (stored: string): string => {
    let value = stored.trim();

    // "dxxxx.cloudfront.net/key" saved without a protocol
    if (!/^https?:\/\//i.test(value) && /^[^/]+\.(cloudfront\.net|amazonaws\.com)\//i.test(value)) {
        value = `https://${value}`;
    }

    let key: string;
    try {
        const url = new URL(value);
        const segments = url.pathname.replace(/^\/+/, '').split('/');
        // Path-style S3 URL: https://s3.<region>.amazonaws.com/<bucket>/<key>
        if (/^s3[.-]/i.test(url.hostname) && url.hostname.endsWith('amazonaws.com')) {
            segments.shift();
        }
        key = segments.join('/');
    } catch {
        // Not a URL, so it is already a key
        key = value.replace(/^\/+/, '');
    }

    if (key.startsWith('api/cdn/')) {
        key = key.slice('api/cdn/'.length);
    }

    // A bucket name left at the front of the key
    for (const bucket of [process.env.S3_BUCKET_PUBLIC, process.env.S3_BUCKET_RAW]) {
        if (bucket && key.startsWith(`${bucket}/`)) {
            key = key.slice(bucket.length + 1);
        }
    }

    return key;
};

interface SignOptions {
    /** Seconds until the URL stops working (default: 1 hour). */
    expiresIn?: number;
    /** Sign for every file next to this one (an HLS playlist and its segments), not just this file. */
    folder?: boolean;
    /** Only honour the URL when the request comes from this IPv4 address. */
    ip?: string;
}

const signFallbackPayload = (scope: string, exp: number, ip?: string): string =>
    crypto.createHmac("sha256", WEBHOOK_SECRET).update(`${scope}:${exp}:${ip || ""}`).digest("hex");

export const verifySignedCdnQuery = (
    requestedKey: string,
    query: { scope?: unknown; exp?: unknown; sig?: unknown; ip?: unknown },
    clientIp?: string
): boolean => {
    const scope = typeof query.scope === "string" ? query.scope : "";
    const exp = Number(query.exp);
    const sig = typeof query.sig === "string" ? query.sig : "";
    const boundIp = typeof query.ip === "string" && query.ip ? query.ip : undefined;

    if (!scope || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000) || !sig) {
        return false;
    }
    if (boundIp && clientIp !== boundIp) {
        return false;
    }

    const matchesScope = scope.endsWith("/") ? requestedKey.startsWith(scope) : requestedKey === scope;
    if (!matchesScope) return false;

    const expected = signFallbackPayload(scope, exp, boundIp);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * Generates a signed URL for a CloudFront asset, or a signed S3-backed `/api/cdn/...`
 * fallback URL when `NEXT_PUBLIC_CLOUDFRONT_URL` is not configured yet.
 * @param s3Key The key of the asset in S3 (e.g., 'videos/<id>/hls/master.m3u8')
 */
export const getSignedVideoUrl = (s3Key: string, { expiresIn = 3600, folder = false, ip }: SignOptions = {}) => {
    if (!CLOUDFRONT_URL || !KEY_PAIR_ID || !PRIVATE_KEY) {
        const exp = Math.floor(Date.now() / 1000) + expiresIn;
        const scope = folder ? s3Key.replace(/[^/]+$/, "") : s3Key;
        const sig = signFallbackPayload(scope, exp, ip);
        const params = new URLSearchParams({
            scope,
            exp: String(exp),
            sig,
            ...(ip ? { ip } : {})
        });
        return `${PUBLIC_API_URL}/api/cdn/${s3Key}?${params.toString()}`;
    }

    const url = `${CLOUDFRONT_URL.replace(/\/$/, '')}/${s3Key}`;

    // Robust PEM Fixer: Ensures headers are on their own lines and base64 content is clean
    const rawKey = PRIVATE_KEY.replace(/"/g, '').trim();
    let base64Content = rawKey
        .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, '')
        .replace(/-----END (?:RSA )?PRIVATE KEY-----/g, '');
    base64Content = base64Content.split('\\n').join('');
    base64Content = base64Content.replace(/\s+/g, '');
    const cleanedKey = `-----BEGIN RSA PRIVATE KEY-----\n${base64Content}\n-----END RSA PRIVATE KEY-----`;

    try {
        // A custom policy is needed to cover a whole folder or to pin the URL to an address
        if (folder || ip) {
            const policy = JSON.stringify({
                Statement: [
                    {
                        Resource: folder ? url.replace(/[^/]+$/, '*') : url,
                        Condition: {
                            DateLessThan: {
                                "AWS:EpochTime": Math.floor(Date.now() / 1000) + expiresIn
                            },
                            ...(ip && { IpAddress: { "AWS:SourceIp": `${ip}/32` } })
                        }
                    }
                ]
            });

            return getSignedUrl({
                url,
                keyPairId: KEY_PAIR_ID,
                privateKey: cleanedKey,
                policy
            });
        }

        // Standard Canned Policy for a single file (thumbnails)
        return getSignedUrl({
            url,
            keyPairId: KEY_PAIR_ID,
            privateKey: cleanedKey,
            dateLessThan: new Date(Date.now() + expiresIn * 1000).toISOString(),
        });
    } catch (error: any) {
        console.error("Error signing CloudFront URL:", error.message);
        return url; // Return unsigned URL as fallback
    }
};

const ONE_WEEK = 7 * 24 * 60 * 60;

/** Signed URL for a stored thumbnail (key or URL), or null when there is none. Covers that one file only. */
export const signThumbnail = (stored: string | null): string | null =>
    stored ? getSignedVideoUrl(extractKey(stored), { expiresIn: ONE_WEEK }) : null;
