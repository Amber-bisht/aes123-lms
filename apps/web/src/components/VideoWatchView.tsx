"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { ArrowLeft, BookOpen, Bot, Clock, Loader2, Lock, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import VideoAIChatDrawer from "@/components/VideoAIChatDrawer";
import VideoPlayer from "@/components/VideoPlayer";
import { useAuthUI } from "@/context/AuthContext";
import { api, ApiError } from "@/lib/api";
import { Video, VideoIntelligence } from "@/types";

const formatTime = (seconds: number): string => {
    const safe = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

export default function VideoWatchView({ video }: { video: Video }) {
    const searchParams = useSearchParams();
    const { data: session, status } = useSession();
    const { openAuthModal } = useAuthUI();

    const rawTime = Number(searchParams.get("t"));
    const initialTime = Number.isFinite(rawTime) && rawTime > 0 ? rawTime : 0;
    const initialAiOpen = searchParams.get("ai") === "1";

    const signedIn = status === "authenticated" && !!session?.appToken;
    const appToken = session?.appToken;

    const [chatOpen, setChatOpen] = useState(initialAiOpen);
    const [playback, setPlayback] = useState<{ src: string; signedQuery: string } | null>(null);
    const [playError, setPlayError] = useState<string | null>(null);
    const [currentTime, setCurrentTime] = useState(initialTime);
    const [seekRequest, setSeekRequest] = useState<{ seconds: number; nonce: number } | null>(null);

    const [intel, setIntel] = useState<VideoIntelligence | null>(null);
    const [infoTab, setInfoTab] = useState<"notes" | "chapters" | "transcript">("notes");

    // Fetch & renew signed playlist URL when signed in
    useEffect(() => {
        if (!signedIn || !appToken) return;

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let renewAfterMs = 0;
        let lastSignedAt = 0;

        const sign = (renew: boolean) => {
            clearTimeout(timer);
            api<{ videoUrl: string; expiresIn: number }>(
                `/videos/${video.id}/play${renew ? "?renew=1" : ""}`,
                appToken
            )
                .then(({ videoUrl, expiresIn }) => {
                    if (cancelled) return;
                    const [src, signedQuery = ""] = videoUrl.split("?");
                    setPlayback((current) => ({ src: current?.src ?? src, signedQuery }));
                    setPlayError(null);
                    lastSignedAt = Date.now();
                    renewAfterMs = Math.max(5, expiresIn * 0.6) * 1000;
                    timer = setTimeout(() => sign(true), renewAfterMs);
                })
                .catch((err: unknown) => {
                    if (cancelled) return;
                    if (err instanceof ApiError && err.isAuthError) {
                        signOut({ redirect: false });
                    } else if (renew) {
                        timer = setTimeout(() => sign(true), 15000);
                    } else {
                        setPlayError(err instanceof Error ? err.message : "Failed to load video");
                    }
                });
        };

        sign(false);

        const onVisible = () => {
            if (document.visibilityState === "visible" && lastSignedAt && Date.now() - lastSignedAt > renewAfterMs) {
                sign(true);
            }
        };
        document.addEventListener("visibilitychange", onVisible);

        return () => {
            cancelled = true;
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [video.id, signedIn, appToken]);

    // Fetch summary, chapters, and transcript when signed in
    useEffect(() => {
        if (!signedIn || !appToken) return;

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const loadIntel = () => {
            api<VideoIntelligence>(`/ai/videos/${video.id}`, appToken)
                .then((data) => {
                    if (cancelled) return;
                    setIntel(data);
                    if (data.aiStatus === "PENDING" || data.aiStatus === "PROCESSING") {
                        timer = setTimeout(loadIntel, 10000);
                    }
                })
                .catch(() => {});
        };

        loadIntel();
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [video.id, signedIn, appToken]);

    const seekTo = (seconds: number) =>
        setSeekRequest((prev) => ({ seconds, nonce: (prev?.nonce ?? 0) + 1 }));

    const handleOpenAskAI = () => {
        if (!signedIn) {
            openAuthModal();
        }
        setChatOpen(true);
    };

    return (
        <div className="min-h-screen bg-white text-gray-900 relative font-sans">
            <div className="fixed inset-0 bg-gradient-mesh opacity-60 z-0 pointer-events-none" />
            <div className="fixed inset-0 bg-grid opacity-80 z-0 pointer-events-none" />

            <main className="relative z-10 max-w-[1360px] mx-auto px-6 pt-8 pb-24">
                <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-gray-900 transition-colors"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        All Videos
                    </Link>

                    <button
                        type="button"
                        onClick={() => (chatOpen ? setChatOpen(false) : handleOpenAskAI())}
                        className={`inline-flex items-center gap-2 px-4 py-2 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                            chatOpen
                                ? "bg-gray-900 text-white border-gray-900"
                                : "bg-white text-gray-900 border-gray-300 hover:border-gray-900"
                        }`}
                    >
                        <Bot className="w-3.5 h-3.5 text-emerald-600" />
                        {chatOpen ? "Close AI Chat" : "Ask AI Question"}
                    </button>
                </div>

                <div className={chatOpen ? "grid grid-cols-1 lg:grid-cols-[1fr_400px] xl:grid-cols-[1fr_430px] gap-8 items-start" : ""}>
                    <div className="min-w-0">
                        {/* Video Player */}
                        <div className="relative aspect-video bg-gray-950 border border-gray-200 shadow-sm overflow-hidden">
                            {!signedIn ? (
                                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-gray-950">
                                    {video.thumbnailUrl && (
                                        <div
                                            style={{ backgroundImage: `url(${JSON.stringify(video.thumbnailUrl)})` }}
                                            className="absolute inset-0 bg-cover bg-center opacity-30"
                                        />
                                    )}
                                    <div className="relative z-10 max-w-sm">
                                        <Lock className="w-7 h-7 text-white/80 mx-auto mb-3" />
                                        <p className="text-xs font-bold uppercase tracking-widest text-white mb-4">
                                            Sign in with Google to play this encrypted video
                                        </p>
                                        <button
                                            type="button"
                                            onClick={openAuthModal}
                                            className="bg-white text-gray-900 px-6 py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-200 transition-colors"
                                        >
                                            Sign in with Google
                                        </button>
                                    </div>
                                </div>
                            ) : playback ? (
                                <VideoPlayer
                                    src={playback.src}
                                    signedQuery={playback.signedQuery}
                                    videoId={video.id}
                                    appToken={appToken!}
                                    userEmail={session?.user?.email ?? undefined}
                                    poster={video.thumbnailUrl ?? undefined}
                                    initialTime={initialTime}
                                    seekRequest={seekRequest}
                                    onTimeUpdate={setCurrentTime}
                                />
                            ) : playError ? (
                                <div className="absolute inset-0 flex items-center justify-center p-8 text-center">
                                    <p className="text-xs font-bold uppercase tracking-widest text-white/70">
                                        {playError}
                                    </p>
                                </div>
                            ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                                    <Loader2 className="w-7 h-7 animate-spin text-white/60" />
                                    <p className="text-[10px] font-bold uppercase tracking-widest text-white/50">
                                        Loading encrypted stream
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Title + Ask AI CTA bar below video */}
                        <div className="mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-gray-100">
                            <div>
                                <h1 className="text-2xl sm:text-3xl font-black tracking-tight uppercase text-gray-900">
                                    {video.title}
                                </h1>
                                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-gray-400">
                                    /{video.slug || video.id}
                                    {video.qualities.length > 0 ? ` · ${video.qualities.join(" / ")}` : ""}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={handleOpenAskAI}
                                className="inline-flex items-center justify-center gap-2 bg-gray-900 text-white px-5 py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 transition-colors shrink-0"
                            >
                                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                                Ask AI Question
                            </button>
                        </div>

                        {/* Simple tabs below: Notes (.md) | Chapters | Transcript */}
                        {signedIn && intel && (intel.chapters.length > 0 || intel.segments.length > 0) && (
                            <div className="mt-5 flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setInfoTab("notes")}
                                    className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                                        infoTab === "notes"
                                            ? "bg-gray-900 text-white border-gray-900"
                                            : "bg-white text-gray-500 border-gray-200 hover:text-gray-900"
                                    }`}
                                >
                                    Notes
                                </button>
                                {intel.chapters.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setInfoTab("chapters")}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                                            infoTab === "chapters"
                                                ? "bg-gray-900 text-white border-gray-900"
                                                : "bg-white text-gray-500 border-gray-200 hover:text-gray-900"
                                        }`}
                                    >
                                        <BookOpen className="w-3 h-3" />
                                        Chapters ({intel.chapters.length})
                                    </button>
                                )}
                                {intel.segments.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setInfoTab("transcript")}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                                            infoTab === "transcript"
                                                ? "bg-gray-900 text-white border-gray-900"
                                                : "bg-white text-gray-500 border-gray-200 hover:text-gray-900"
                                        }`}
                                    >
                                        <Clock className="w-3 h-3" />
                                        Transcript
                                    </button>
                                )}
                            </div>
                        )}

                        {infoTab === "chapters" && intel ? (
                            <div className="mt-6 space-y-2">
                                {intel.chapters.map((ch) => {
                                    const active = currentTime >= ch.startSec && currentTime < ch.endSec;
                                    return (
                                        <button
                                            key={ch.id}
                                            type="button"
                                            onClick={() => seekTo(ch.startSec)}
                                            className={`w-full text-left p-4 border transition-colors ${
                                                active
                                                    ? "border-emerald-500 bg-emerald-50/60"
                                                    : "border-gray-200 bg-white hover:border-gray-900"
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-3 mb-1">
                                                <span className="text-xs font-bold text-gray-900">{ch.title}</span>
                                                <span className="text-[10px] font-bold tabular-nums text-emerald-700">
                                                    {formatTime(ch.startSec)}
                                                </span>
                                            </div>
                                            {ch.summary && <p className="text-xs text-gray-600">{ch.summary}</p>}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : infoTab === "transcript" && intel ? (
                            <div className="mt-6 bg-white border border-gray-200 divide-y divide-gray-100 max-h-96 overflow-y-auto">
                                {intel.segments.map((seg) => {
                                    const active = currentTime >= seg.startSec && currentTime < seg.endSec;
                                    return (
                                        <button
                                            key={seg.id}
                                            type="button"
                                            onClick={() => seekTo(seg.startSec)}
                                            className={`w-full text-left flex items-start gap-3 px-4 py-2.5 text-xs transition-colors ${
                                                active ? "bg-emerald-50 text-gray-900" : "hover:bg-gray-50 text-gray-700"
                                            }`}
                                        >
                                            <span className="font-bold tabular-nums text-emerald-700 shrink-0 pt-0.5">
                                                {formatTime(seg.startSec)}
                                            </span>
                                            <span>{seg.text}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            /* Simple rendered .md below the video */
                            <div className="mt-6 max-w-3xl text-sm leading-relaxed text-gray-700 [&_a]:underline [&_code]:bg-gray-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-gray-900 [&_h1]:mb-3 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-gray-900 [&_h2]:mb-2 [&_h3]:font-bold [&_h3]:text-gray-900 [&_h3]:mb-2 [&_li]:mb-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-4 [&_p]:mb-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-4">
                                {video.description ? (
                                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{video.description}</ReactMarkdown>
                                ) : intel?.summary ? (
                                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{intel.summary}</ReactMarkdown>
                                ) : (
                                    <p className="text-xs text-gray-400">No notes added for this video yet.</p>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Right-side AI chat window */}
                    {chatOpen && (
                        <VideoAIChatDrawer
                            videoId={video.id}
                            videoTitle={video.title}
                            signedIn={signedIn}
                            appToken={appToken}
                            onRequireAuth={openAuthModal}
                            onAuthError={() => signOut({ redirect: false })}
                            onSeek={seekTo}
                            onClose={() => setChatOpen(false)}
                        />
                    )}
                </div>
            </main>
        </div>
    );
}
