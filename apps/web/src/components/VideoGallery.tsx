"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { Lock, Play, Sparkles } from "lucide-react";
import LibraryIntelligenceBar from "@/components/LibraryIntelligenceBar";
import { useAuthUI } from "@/context/AuthContext";
import { Video } from "@/types";

export default function VideoGallery({ videos }: { videos: Video[] }) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { data: session, status } = useSession();
    const { openAuthModal } = useAuthUI();

    const legacyId = searchParams.get("v");
    const legacyTime = searchParams.get("t");
    const signedIn = status === "authenticated" && !!session?.appToken;

    // Backwards-compatible redirect for old /?v=<id> links
    useEffect(() => {
        if (!legacyId) return;
        const match = videos.find((v) => v.id === legacyId || v.slug === legacyId);
        if (match) {
            const target = `/${match.slug || match.id}${legacyTime ? `?t=${encodeURIComponent(legacyTime)}` : ""}`;
            router.replace(target);
        }
    }, [legacyId, legacyTime, videos, router]);

    const handleJumpToTimestamp = (slugOrId: string, seconds: number) => {
        router.push(`/${slugOrId}?t=${Math.floor(seconds)}&ai=1`);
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
                    <VideoCard
                        key={video.id}
                        video={video}
                        signedIn={signedIn}
                        onRequireAuth={openAuthModal}
                    />
                ))}
            </div>
        </>
    );
}

function VideoCard({
    video,
    signedIn,
    onRequireAuth,
}: {
    video: Video;
    signedIn: boolean;
    onRequireAuth: () => void;
}) {
    const router = useRouter();
    const watchPath = `/${video.slug || video.id}`;

    const handleAskDoubt = () => {
        if (!signedIn) {
            onRequireAuth();
            return;
        }
        router.push(`${watchPath}?ai=1`);
    };

    return (
        <div className="group flex flex-col bg-white border border-gray-100 transition-all hover:border-gray-900 hover:shadow-2xl hover:shadow-gray-200/50">
            <Link href={watchPath} className="block focus-visible:outline-none">
                <div className="relative w-full aspect-video bg-gray-900 overflow-hidden">
                    {video.thumbnailUrl && (
                        <div
                            style={{ backgroundImage: `url(${JSON.stringify(video.thumbnailUrl)})` }}
                            className="absolute inset-0 bg-cover bg-center transition-transform duration-700 group-hover:scale-105"
                        />
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/5 group-hover:bg-black/25 transition-colors">
                        <div className="w-14 h-14 bg-white/20 backdrop-blur-md border border-white/40 flex items-center justify-center transition-all duration-300 group-hover:scale-110 group-hover:bg-white/35">
                            {signedIn ? (
                                <Play className="w-5 h-5 text-white fill-white" />
                            ) : (
                                <Lock className="w-5 h-5 text-white" />
                            )}
                        </div>
                    </div>
                    {video.qualities.length > 0 && (
                        <div className="absolute top-3 right-3 flex gap-1">
                            {video.qualities.map((quality) => (
                                <span
                                    key={quality}
                                    className="bg-black/70 text-white text-[9px] font-bold uppercase tracking-widest px-2 py-1"
                                >
                                    {quality}
                                </span>
                            ))}
                        </div>
                    )}
                </div>

                <div className="px-6 pt-5 pb-4">
                    <h3 className="text-lg font-bold uppercase tracking-tight text-gray-900 leading-tight line-clamp-2">
                        {video.title}
                    </h3>
                </div>
            </Link>

            <div className="mt-auto px-6 pb-5 pt-3 border-t border-gray-50 flex items-center justify-between gap-3">
                <button
                    type="button"
                    onClick={handleAskDoubt}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest border border-gray-200 text-gray-700 hover:border-gray-900 hover:text-gray-900 transition-colors"
                >
                    <Sparkles className="w-3 h-3 text-emerald-600" />
                    Ask doubt with AI
                </button>
                <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400 tabular-nums">
                    {new Date(video.createdAt).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric"
                    })}
                </span>
            </div>
        </div>
    );
}
