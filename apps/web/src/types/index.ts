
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
    status: "PROCESSING" | "READY";
    published: boolean;
    updatedAt: string;
}

export interface AdminUser {
    id: string;
    email: string;
    role: "USER" | "ADMIN";
    createdAt: string;
    ipLogs: {
        ip: string;
        userAgent: string | null;
        city: string | null;
        country: string | null;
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
