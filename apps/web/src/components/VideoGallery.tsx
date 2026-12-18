"use client";

import { useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Lock, Play } from "lucide-react";
import PlayerModal from "@/components/PlayerModal";
import LibraryIntelligenceBar from "@/components/LibraryIntelligenceBar";
import { useAuthUI } from "@/context/AuthContext";
import { Video } from "@/types";

// Card text is plain: drop the Markdown markers from the description
const plainText = (markdown: string) => markdown.replace(/[#*_`>[\]]/g, "").trim();

/**
 * The home page grid. The selected video lives in the URL (`/?v=<id>`), so the
 * choice survives the Google sign-in redirect and the video opens when the user returns.
 */
export default function VideoGallery({ videos }: { videos: Video[] }) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { data: session, status } = useSession();
    const { openAuthModal } = useAuthUI();

    const selectedId = searchParams.get("v");
    const rawTime = Number(searchParams.get("t"));
    const initialTime = Number.isFinite(rawTime) && rawTime > 0 ? rawTime : 0;
    const selected = videos.find((video) => video.id === selectedId) ?? null;
    const signedIn = status === "authenticated" && !!session?.appToken;
    const needsSignIn = status !== "loading" && !signedIn;

    const select = useCallback(
        (id: string | null, timeSec?: number) => {
            if (!id) {
                router.replace("/", { scroll: false });
                return;
            }
            const tParam = timeSec && timeSec > 0 ? `&t=${Math.floor(timeSec)}` : "";
            router.replace(`/?v=${id}${tParam}`, { scroll: false });
        },
        [router]
    );
    const closePlayer = useCallback(() => select(null), [select]);

    // Arriving on /?v=<id> while signed out (a shared link, or an expired session): ask to sign in
    useEffect(() => {
        if (selected && needsSignIn) openAuthModal();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected?.id, needsSignIn]);

    const handleCardClick = (video: Video) => {
        select(video.id);
        if (needsSignIn) openAuthModal();
    };

    const handleJumpToTimestamp = (videoId: string, seconds: number) => {
        select(videoId, seconds);
        if (needsSignIn) openAuthModal();
    };

    if (videos.length === 0) {
        return (
            <div className="py-24 bg-white border border-gray-100 text-center">
                <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400">No videos published yet</p>
            </div>
        );
    }

    return (
        <>
            <LibraryIntelligenceBar
                appToken={session?.appToken}
                signedIn={signedIn}
                onRequireAuth={openAuthModal}
                onJumpToTimestamp={handleJumpToTimestamp}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
                {videos.map((video) => (
                    <VideoCard key={video.id} video={video} signedIn={signedIn} onClick={() => handleCardClick(video)} />
                ))}
            </div>

            {selected && signedIn && (
                <PlayerModal
                    key={`${selected.id}:${initialTime}`}
                    video={selected}
                    appToken={session.appToken!}
                    userEmail={session.user?.email ?? undefined}
                    initialTime={initialTime}
                    onSwitchVideo={(targetId, timeSec) => select(targetId, timeSec)}
                    onClose={closePlayer}
                    // The API token outlived its 24h: drop the session, which reopens the sign-in popup
                    onAuthError={() => signOut({ redirect: false })}
                />
            )}
        </>
    );
}

function VideoCard({ video, signedIn, onClick }: { video: Video; signedIn: boolean; onClick: () => void }) {
    return (
        <button
            onClick={onClick}
            className="group flex flex-col text-left bg-white border border-gray-100 transition-all hover:border-gray-900 hover:shadow-2xl hover:shadow-gray-200/50 focus-visible:outline-none focus-visible:border-gray-900"
        >
            <div className="relative w-full aspect-video bg-gray-900 overflow-hidden">
                {/* A CSS background, so a thumbnail that fails to load just leaves the dark tile (no broken-image icon) */}
                {video.thumbnailUrl && (
                    <div
                        style={{ backgroundImage: `url(${JSON.stringify(video.thumbnailUrl)})` }}
                        className="absolute inset-0 bg-cover bg-center transition-transform duration-700 group-hover:scale-105"
                    />
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-black/10 group-hover:bg-black/30 transition-colors">
                    <div className="w-14 h-14 bg-white flex items-center justify-center shadow-2xl transition-transform duration-300 group-hover:scale-110">
                        {signedIn ? (
                            <Play className="w-5 h-5 text-gray-900 fill-gray-900" />
                        ) : (
                            <Lock className="w-5 h-5 text-gray-900" />
                        )}
                    </div>
                </div>
                {video.qualities.length > 0 && (
                    <div className="absolute top-3 right-3 flex gap-1">
                        {video.qualities.map((quality) => (
                            <span key={quality} className="bg-black/70 text-white text-[9px] font-bold uppercase tracking-widest px-2 py-1">
                                {quality}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            <div className="p-6 flex-1 flex flex-col w-full">
                <h3 className="text-lg font-bold uppercase tracking-tight text-gray-900 leading-tight mb-3 line-clamp-2">
                    {video.title}
                </h3>
                {video.description && (
                    <p className="text-sm text-gray-500 font-medium leading-relaxed line-clamp-2 mb-6">
                        {plainText(video.description)}
                    </p>
                )}
                <div className="mt-auto pt-4 border-t border-gray-50 flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-gray-400">
                    <span>{signedIn ? "Play video" : "Sign in to play"}</span>
                    <span className="tabular-nums">
                        {new Date(video.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
                    </span>
                </div>
            </div>
        </button>
    );
}
