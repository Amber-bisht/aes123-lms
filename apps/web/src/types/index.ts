
// What GET /api/videos returns. Never contains a playlist URL or a key.
export interface Video {
    id: string;
    title: string;
    description: string | null; // Markdown
    thumbnailUrl: string | null; // Signed CloudFront URL
    qualities: string[];
    createdAt: string;
}

// What the admin endpoints return
export interface AdminVideo extends Video {
    status: "PROCESSING" | "READY" | "FAILED";
    published: boolean;
    jobId: string | null; // MediaConvert job, once the upload has been handed over
    processingError: string | null; // why the job failed
    progress: number | null; // MediaConvert's estimate (0-100) while the job runs
    updatedAt: string;
}

export interface AdminUser {
    id: string;
    email: string;
    role: "USER" | "ADMIN";
    createdAt: string;
    sessionsLast24h: number; // Player sessions started in the last 24 hours, counted by the API
    ipLogs: {
        ip: string;
        userAgent: string | null;
        deviceFingerprint: string | null;
        lastSeen: string;
    }[];
    flags: {
        id: string;
        type: string;
        severity: string;
        createdAt: string;
    }[];
}
