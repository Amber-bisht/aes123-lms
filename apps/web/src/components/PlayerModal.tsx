"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import VideoPlayer from "@/components/VideoPlayer";
import VideoIntelligencePanel from "@/components/VideoIntelligencePanel";
import { api, ApiError } from "@/lib/api";
import { Video } from "@/types";

interface PlayerModalProps {
    video: Pick<Video, "id" | "title" | "description" | "thumbnailUrl">;
    appToken: string;
    userEmail?: string;
    initialTime?: number;
    onSwitchVideo?: (videoId: string, timeSec?: number) => void;
    onClose: () => void;
    /** The API rejected the app token (expired or revoked). */
    onAuthError: () => void;
}

/**
 * Full-screen overlay that plays one video.
 * Mount it with `key={video.id}` so switching videos starts from a clean state.
 * Only ever rendered in the browser, after a click or once the session is known.
 */
export default function PlayerModal({
    video,
    appToken,
    userEmail,
    initialTime = 0,
    onSwitchVideo,
    onClose,
    onAuthError
}: PlayerModalProps) {
    // The playlist URL stays the same for the whole session; only its signature is replaced
    const [playback, setPlayback] = useState<{ src: string; signedQuery: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [currentTime, setCurrentTime] = useState(initialTime);
    const [seekRequest, setSeekRequest] = useState<{ seconds: number; nonce: number } | null>(null);

    // Signed playlist URLs are short-lived. Ask for one to start, then renew it before it
    // runs out, for as long as the player is open.
    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let renewAfterMs = 0;
        let lastSignedAt = 0;

        const sign = (renew: boolean) => {
            clearTimeout(timer);
            api<{ videoUrl: string; expiresIn: number }>(`/videos/${video.id}/play${renew ? "?renew=1" : ""}`, appToken)
                .then(({ videoUrl, expiresIn }) => {
                    if (cancelled) return;
                    const [src, signedQuery = ""] = videoUrl.split("?");
                    setPlayback((current) => ({ src: current?.src ?? src, signedQuery }));
                    lastSignedAt = Date.now();
                    renewAfterMs = Math.max(5, expiresIn * 0.6) * 1000;
                    timer = setTimeout(() => sign(true), renewAfterMs);
                })
                .catch((err: unknown) => {
                    if (cancelled) return;
                    if (err instanceof ApiError && err.isAuthError) onAuthError();
                    else if (renew) timer = setTimeout(() => sign(true), 15000); // Keep trying; the current signature may still be valid
                    else setError(err instanceof Error ? err.message : "Failed to load video");
                });
        };
        sign(false);

        // A tab that was asleep can wake up with an expired signature: renew straight away
        const onVisible = () => {
            if (document.visibilityState === "visible" && lastSignedAt && Date.now() - lastSignedAt > renewAfterMs) sign(true);
        };
        document.addEventListener("visibilitychange", onVisible);

        return () => {
            cancelled = true;
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", onVisible);
        };
        // onAuthError is intentionally left out: it is only called, never read during render
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [video.id, appToken]);

    // Escape closes the overlay, and the page behind it does not scroll
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !document.fullscreenElement) onClose();
        };
        document.addEventListener("keydown", onKeyDown);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.removeEventListener("keydown", onKeyDown);
            document.body.style.overflow = previousOverflow;
        };
    }, [onClose]);

    // Rendered into <body> so it sits above the sticky navbar whatever stacking context the caller is in
    return createPortal(
        <div
            role="dialog"
            aria-modal="true"
            aria-label={video.title}
            className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-sm overflow-y-auto"
            onClick={onClose}
        >
            <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-start justify-between gap-6 mb-6">
                    <h2 className="text-xl sm:text-2xl font-bold uppercase tracking-tight text-white leading-tight">
                        {video.title}
                    </h2>
                    <button
                        onClick={onClose}
                        aria-label="Close player"
                        className="shrink-0 p-2 text-white/60 hover:text-white hover:bg-white/10 transition-colors"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="relative aspect-video bg-black">
                    {playback ? (
                        <VideoPlayer
                            src={playback.src}
                            signedQuery={playback.signedQuery}
                            videoId={video.id}
                            appToken={appToken}
                            userEmail={userEmail}
                            poster={video.thumbnailUrl ?? undefined}
                            initialTime={initialTime}
                            seekRequest={seekRequest}
                            onTimeUpdate={setCurrentTime}
                        />
                    ) : error ? (
                        <div className="absolute inset-0 flex items-center justify-center text-center p-8">
                            <p className="text-[11px] font-bold uppercase tracking-widest text-white/60">{error}</p>
                        </div>
                    ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
                            <Loader2 className="w-8 h-8 animate-spin text-white/60" />
                            <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">Loading video</p>
                        </div>
                    )}
                </div>

                {video.description && (
                    <div className="mt-8 max-w-3xl text-sm leading-relaxed text-white/70 [&_a]:underline [&_code]:bg-white/10 [&_code]:px-1 [&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-white [&_h1]:mb-3 [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-white [&_h2]:mb-3 [&_h3]:font-bold [&_h3]:text-white [&_h3]:mb-2 [&_li]:mb-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-4 [&_p]:mb-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-4">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{video.description}</ReactMarkdown>
                    </div>
                )}

                <VideoIntelligencePanel
                    videoId={video.id}
                    appToken={appToken}
                    currentTime={currentTime}
                    onSeek={(seconds) => setSeekRequest({ seconds, nonce: Date.now() })}
                    onSwitchVideo={onSwitchVideo}
                    onAuthError={onAuthError}
                />
            </div>
        </div>,
        document.body
    );
}
