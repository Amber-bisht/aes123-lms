export type AIStatus = "NONE" | "PENDING" | "PROCESSING" | "READY" | "FAILED";

// What GET /api/videos returns. Never contains a playlist URL or a key.
export interface Video {
    id: string;
    slug: string | null;
    title: string;
    description: string | null; // Markdown
    thumbnailUrl: string | null; // Signed CloudFront URL
    qualities: string[];
    aiStatus?: AIStatus;
    summary?: string | null;
    createdAt: string;
}

// What the admin endpoints return
export interface AdminVideo extends Video {
    status: "PROCESSING" | "READY" | "FAILED";
    published: boolean;
    jobId: string | null; // MediaConvert job, once the upload has been handed over
    processingError: string | null; // why the job failed
    progress: number | null; // MediaConvert's estimate (0-100) while the job runs
    aiStatus: AIStatus;
    aiError: string | null;
    updatedAt: string;
}

export interface VideoChapter {
    id: string;
    startSec: number;
    endSec: number;
    title: string;
    summary: string | null;
}

export interface TranscriptSegment {
    id: string;
    startSec: number;
    endSec: number;
    text: string;
}

export interface VideoIntelligence {
    videoId: string;
    title: string;
    aiStatus: AIStatus;
    summary: string | null;
    aiError: string | null;
    chapters: VideoChapter[];
    segments: TranscriptSegment[];
}

export interface SemanticSearchResult {
    chunkId: string;
    videoId: string;
    videoSlug: string | null;
    videoTitle: string;
    startSec: number;
    endSec: number;
    timestamp: string;
    snippet: string;
    score: number;
}

export interface TimestampCitation {
    videoId: string;
    videoSlug: string | null;
    videoTitle: string;
    startSec: number;
    endSec: number;
    timestamp: string;
    quote: string;
    score?: number;
}

export interface AgentStep {
    tool: string;
    detail: string;
}

export interface AdminUser {
    id: string;
    email: string;
    role: "USER" | "ADMIN";
    aiMessageCount?: number;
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
