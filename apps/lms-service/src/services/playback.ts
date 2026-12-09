
import net from 'net';
import crypto from 'crypto';
import { Request } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';

// Server-side playback control.
//
// The browser cannot be trusted to report on itself, and segment downloads go to the CDN
// where this API never sees them. What the API does see, and controls, is every request for
// a video key. Normal viewing needs one key per player session, so key requests are logged,
// limited per account, and anything beyond the limits is refused and flagged.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Key requests one account may make. Reloading a page a few times stays well inside these. */
export const KEY_LIMITS = { perVideoPerHour: 10, perHour: 60 };

/** Playing from this many addresses within a day looks like a shared account. */
const MANY_IPS_PER_DAY = 4;

/** How long playback events are kept. */
const EVENT_RETENTION_DAYS = 30;

/** The client address as Express derived it from the trusted proxy hops, or "unknown". */
export const clientIp = (req: Request): string => {
    let ip = req.ip ?? '';
    if (ip.startsWith('::ffff:')) ip = ip.slice(7); // IPv4 seen through an IPv6 socket
    return net.isIP(ip) ? ip : 'unknown';
};

// At most one flag of each type per account per hour, so the admin table stays readable
const raiseFlag = async (userId: string, type: string, severity: string, metadata: Prisma.InputJsonObject) => {
    const recent = await prisma.securityFlag.findFirst({
        where: { userId, type, createdAt: { gte: new Date(Date.now() - HOUR) } },
        select: { id: true }
    });
    if (!recent) await prisma.securityFlag.create({ data: { userId, type, severity, metadata } });
};

/** False when this account has used up its key requests; the account is flagged. */
export const allowKeyRequest = async (userId: string, videoId: string, ip: string): Promise<boolean> => {
    const lastHour = { gte: new Date(Date.now() - HOUR) };
    const [forVideo, total] = await Promise.all([
        prisma.playbackEvent.count({ where: { userId, videoId, type: 'KEY', createdAt: lastHour } }),
        prisma.playbackEvent.count({ where: { userId, type: 'KEY', createdAt: lastHour } })
    ]);

    if (forVideo < KEY_LIMITS.perVideoPerHour && total < KEY_LIMITS.perHour) return true;

    await raiseFlag(userId, 'KEY_REQUEST_LIMIT', 'HIGH', {
        videoId,
        ip,
        keysForThisVideoLastHour: forVideo,
        keysLastHour: total
    });
    return false;
};

/** Records that a signed playlist URL was issued. */
export const recordPlay = (userId: string, videoId: string, ip: string) =>
    prisma.playbackEvent.create({ data: { userId, videoId, type: 'PLAY', ip } });

/** Records that a key was handed out, and updates the account's address and device history. */
export const recordKeyIssued = async (req: Request, userId: string, videoId: string) => {
    const ip = clientIp(req);
    await prisma.playbackEvent.create({ data: { userId, videoId, type: 'KEY', ip } });

    const userAgent = (req.headers['user-agent'] || 'unknown').slice(0, 300);
    // Simple device fingerprint: hash of the User-Agent
    const deviceFingerprint = crypto.createHash('sha256').update(userAgent).digest('hex').slice(0, 16);
    const id = `iplog_${userId}_${ip.replace(/[:.]/g, '_')}`;

    await prisma.iPLog.upsert({
        where: { id },
        update: { lastSeen: new Date(), userAgent, deviceFingerprint },
        create: { id, userId, ip, userAgent, deviceFingerprint }
    });

    const addressesToday = await prisma.iPLog.count({
        where: { userId, ip: { not: 'unknown' }, lastSeen: { gte: new Date(Date.now() - DAY) } }
    });
    if (addressesToday >= MANY_IPS_PER_DAY) {
        await raiseFlag(userId, 'MANY_IPS', 'MEDIUM', { addressesLast24h: addressesToday });
    }
};

/** Deletes playback events past the retention period. */
export const prunePlaybackEvents = () =>
    prisma.playbackEvent.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - EVENT_RETENTION_DAYS * DAY) } }
    });
