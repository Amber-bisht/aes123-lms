
import crypto from 'crypto';
import { VIDEO_KEY_SECRET } from '../config';
import { prisma } from '../db';

// Per-video AES keys are stored encrypted (AES-256-GCM) under a key derived from VIDEO_KEY_SECRET,
// so a copy of the database alone does not reveal them.
//
// Stored format:  enc:v1:<iv>:<auth tag>:<ciphertext>   (each part base64url)

const PREFIX = 'enc:v1:';
const masterKey = crypto.createHash('sha256').update(VIDEO_KEY_SECRET).digest();

const isSealed = (stored: string) => stored.startsWith(PREFIX);

/** Encrypts a hex AES key for storage. */
export const sealKey = (hexKey: string): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(hexKey, 'hex')), cipher.final()]);

    return PREFIX + [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join(':');
};

/** Returns the raw AES key bytes for a stored value. Never send the result anywhere unwrapped. */
export const openKey = (stored: string): Buffer => {
    // Rows written before keys were encrypted at rest hold the plain hex key
    if (!isSealed(stored)) return Buffer.from(stored, 'hex');

    const [iv, tag, ciphertext] = stored.slice(PREFIX.length).split(':').map(part => Buffer.from(part, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
};

/** One-off upgrade at startup: encrypt any key that is still stored as plain hex. */
export const sealStoredKeys = async () => {
    const videos = await prisma.video.findMany({
        where: { encryptionKey: { not: null }, NOT: { encryptionKey: { startsWith: PREFIX } } },
        select: { id: true, encryptionKey: true }
    });

    for (const { id, encryptionKey } of videos) {
        await prisma.video.update({ where: { id }, data: { encryptionKey: sealKey(encryptionKey!) } });
    }

    if (videos.length > 0) console.log(`Encrypted ${videos.length} stored video key(s) at rest`);
};
