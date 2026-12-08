
// Decryption worker.
// 1. ECDH handshake with the API to receive the video's AES key (never sent in the clear).
// 2. Fetches each encrypted HLS segment and decrypts it (AES-128-CBC) off the main thread.

let config = null;       // { apiUrl, videoId, appToken } - sent once by the player
let sessionPromise = null; // resolves to { key: CryptoKey, iv: Uint8Array }

// Rapid Fetch Detection
// 25 segments = ~4 minutes of video. Requesting that much in under 10s is not normal playback.
const WINDOW_MS = 10000;
const MAX_SEGMENTS_PER_WINDOW = 25;
let windowStart = Date.now();
let segmentCount = 0;
let flaggedThisWindow = false;

// Perform ECDH Handshake with Backend
async function performHandshake() {
    // 1. Generate Client-side EC Key Pair (P-256)
    const keyPair = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        true, // extractable
        ["deriveKey", "deriveBits"]
    );

    const exportedPublicKey = await crypto.subtle.exportKey("raw", keyPair.publicKey);

    // 2. Send Public Key to Server for Handshake
    const response = await fetch(`${config.apiUrl}/videos/${config.videoId}/handshake`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${config.appToken}`
        },
        body: JSON.stringify({ clientPublicKey: bufToHex(exportedPublicKey) })
    });

    if (!response.ok) throw new Error(`Handshake failed (${response.status})`);
    const data = await response.json();

    // 3. Complete ECDH and derive Shared Secret
    const serverPubKey = await crypto.subtle.importKey(
        "raw",
        hexToBytes(data.serverPublicKey),
        { name: "ECDH", namedCurve: "P-256" },
        true,
        []
    );

    const sharedSecret = await crypto.subtle.deriveBits(
        { name: "ECDH", public: serverPubKey },
        keyPair.privateKey,
        256
    );

    // 4. Decrypt the AES Package using the Shared Secret
    const vaultKey = await crypto.subtle.importKey(
        "raw",
        await crypto.subtle.digest("SHA-256", sharedSecret),
        { name: "AES-GCM" },
        false,
        ["decrypt"]
    );

    const decryptedPackage = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: hexToBytes(data.vaultIv), tagLength: 128 },
        vaultKey,
        hexToBytes(data.encryptedPackage + data.authTag)
    );

    const packageData = JSON.parse(new TextDecoder().decode(decryptedPackage));

    // 5. Keep the video key as a non-extractable CryptoKey for the rest of the session
    const key = await crypto.subtle.importKey(
        "raw",
        hexToBytes(packageData.key),
        { name: "AES-CBC" },
        false,
        ["decrypt"]
    );

    return { key, iv: hexToBytes(packageData.iv) };
}

// One handshake per session, shared by every segment request. A failed one can be retried.
function getSession() {
    if (!sessionPromise) {
        sessionPromise = performHandshake().catch((error) => {
            sessionPromise = null;
            throw error;
        });
    }
    return sessionPromise;
}

// Heuristic DOWNLOAD Detection: flag the account once per window if segments are pulled too fast
function trackSegmentRate(chunkUrl) {
    const now = Date.now();
    if (now - windowStart > WINDOW_MS) {
        windowStart = now;
        segmentCount = 0;
        flaggedThisWindow = false;
    }

    segmentCount++;
    if (segmentCount <= MAX_SEGMENTS_PER_WINDOW || flaggedThisWindow) return;
    flaggedThisWindow = true;

    fetch(`${config.apiUrl}/security/flag`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${config.appToken}`
        },
        body: JSON.stringify({
            type: "RAPID_DOWNLOAD",
            severity: "HIGH",
            metadata: {
                videoId: config.videoId,
                videoUrl: chunkUrl.split('?')[0],
                rate: `${segmentCount} segments in the last 10s`
            }
        })
    }).catch(() => { }); // Fire and forget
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
        const { chunkUrl, id } = payload;

        try {
            trackSegmentRate(chunkUrl);

            const session = await getSession();

            // 1. Fetch Encrypted Chunk (Authenticated via CloudFront policy in URL)
            const response = await fetch(chunkUrl);
            if (!response.ok) throw new Error(`Segment request failed (${response.status})`);
            const encryptedBuffer = await response.arrayBuffer();

            // 2. Decrypt the Segment
            const decryptedBuffer = await crypto.subtle.decrypt(
                { name: "AES-CBC", iv: session.iv },
                session.key,
                encryptedBuffer
            );

            // 3. Return to main thread
            self.postMessage({ id, decryptedBuffer }, [decryptedBuffer]);

        } catch (error) {
            console.error("Worker Decryption Error:", error);
            self.postMessage({ id, error: error.message });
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
