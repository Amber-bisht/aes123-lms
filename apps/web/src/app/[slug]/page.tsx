import { Suspense } from "react";
import { notFound } from "next/navigation";
import VideoWatchView from "@/components/VideoWatchView";
import { Video } from "@/types";

export const dynamic = "force-dynamic";

async function getVideo(slug: string): Promise<Video | null> {
    try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/videos/${encodeURIComponent(slug)}`, {
            cache: "no-store",
            signal: AbortSignal.timeout(5000)
        });
        if (!res.ok) return null;
        return res.json();
    } catch {
        return null;
    }
}

export default async function VideoSlugPage({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    const video = await getVideo(slug);
    if (!video) notFound();

    return (
        <Suspense>
            <VideoWatchView video={video} />
        </Suspense>
    );
}
