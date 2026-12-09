
// Decryption worker.
// 1. Handshake with the API. The video key arrives wrapped and is unwrapped inside the
//    browser's crypto engine into a key that cannot be exported: its raw bytes are never
//    on the wire and never visible to script, here or on the page.
// 2. Fetches each encrypted HLS segment and decrypts it (AES-128-CBC) off the main thread.
//
// There is no abuse detection in here on purpose: anything a browser reports about itself
// can be skipped. The API counts and limits key requests on the server instead.

let config = null;         // { apiUrl, videoId, appToken } - sent once by the player
let sessionPromise = null; // resolves to { key: CryptoKey, iv: Uint8Array | null }

// ECDH shared secret -> HKDF -> AES-GCM wrapping key. Every step stays a non-extractable key.
async function deriveWrappingKey(privateKey, serverPublicKey, salt, info) {
    const hkdf = { name: "HKDF", hash: "SHA-256", salt, info };
    const aesGcm = { name: "AES-GCM", length: 256 };
    const ecdh = { name: "ECDH", public: serverPublicKey };

    let secret;
    try {
        secret = await crypto.subtle.deriveKey(ecdh, privateKey, "HKDF", false, ["deriveKey"]);
    } catch {
        // Engines that cannot turn an ECDH exchange straight into an HKDF key
        const bits = await crypto.subtle.deriveBits(ecdh, privateKey, 256);
        secret = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
    }

    return crypto.subtle.deriveKey(hkdf, secret, aesGcm, false, ["unwrapKey"]);
}

async function performHandshake() {
    // 1. One-time key pair for this player session. The private half cannot be exported.
    const keyPair = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        false,
        ["deriveKey", "deriveBits"]
    );
    const publicKey = await crypto.subtle.exportKey("raw", keyPair.publicKey);

    // 2. Exchange public keys with the API
    const response = await fetch(`${config.apiUrl}/videos/${config.videoId}/handshake`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${config.appToken}`
        },
        body: JSON.stringify({ clientPublicKey: bufToHex(publicKey) })
    });

    if (!response.ok) {
        // A refusal from the API is final for this session: the player should stop, not retry
        const error = new Error(
            response.status === 429
                ? "Too many playback requests for this account. Try again later."
                : `Handshake failed (${response.status})`
        );
        error.status = response.status;
        throw error;
    }
    const data = await response.json();

    const serverPublicKey = await crypto.subtle.importKey(
        "raw",
        hexToBytes(data.serverPublicKey),
        { name: "ECDH", namedCurve: "P-256" },
        false,
        []
    );

    // 3. Same derivation as the API: the wrapping key is bound to this exchange and this video
    const wrappingKey = await deriveWrappingKey(
        keyPair.privateKey,
        serverPublicKey,
        hexToBytes(data.salt),
        new TextEncoder().encode(`lms-video-key:${config.videoId}`)
    );

    // 4. Unwrap the video key directly into a non-extractable AES key
    const key = await crypto.subtle.unwrapKey(
        "raw",
        hexToBytes(data.wrappedKey),
        wrappingKey,
        { name: "AES-GCM", iv: hexToBytes(data.wrapIv), tagLength: 128 },
        { name: "AES-CBC" },
        false,
        ["decrypt"]
    );

    // Older videos share one IV across segments; newer ones use each segment's sequence number
    return { key, iv: data.iv ? hexToBytes(data.iv) : null };
}

// One handshake per player session, shared by every segment request. A failed one can be retried.
function getSession() {
    if (!sessionPromise) {
        sessionPromise = performHandshake().catch((error) => {
            sessionPromise = null;
            throw error;
        });
    }
    return sessionPromise;
}

// HLS default when the playlist carries no IV: the segment's media sequence number, big-endian
function segmentIv(session, sequenceNumber) {
    if (session.iv) return session.iv;
    if (!Number.isInteger(sequenceNumber)) throw new Error("Segment sequence number missing");

    const iv = new Uint8Array(16);
    new DataView(iv.buffer).setUint32(12, sequenceNumber);
    return iv;
}

self.addEventListener('message', async (e) => {
    const { type, payload } = e.data;

    // Handle Initialization (from VideoPlayer)
    if (type === 'INIT') {
        config = e.data.config;
        return;
    }

    // Handle Decryption Request
    if (type === 'DECRYPT_SEGMENT') {
        const { chunkUrl, id, sn } = payload;

        try {
            const session = await getSession();

            // 1. Fetch Encrypted Chunk (Authenticated via CloudFront policy in URL)
            const response = await fetch(chunkUrl);
            if (!response.ok) throw new Error(`Segment request failed (${response.status})`);
            const encryptedBuffer = await response.arrayBuffer();

            // 2. Decrypt the Segment
            const decryptedBuffer = await crypto.subtle.decrypt(
                { name: "AES-CBC", iv: segmentIv(session, sn) },
                session.key,
                encryptedBuffer
            );

            // 3. Return to main thread
            self.postMessage({ id, decryptedBuffer }, [decryptedBuffer]);

        } catch (error) {
            console.error("Worker Decryption Error:", error);
            self.postMessage({ id, error: error.message, status: error.status });
        }
    }
});

// Helper Functions
function hexToBytes(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return bytes;
}

function bufToHex(buffer) {
    return Array.from(new Uint8Array(buffer))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}
