import { Suspense } from "react";
import VideoGallery from "@/components/VideoGallery";
import { Video } from "@/types";

// Always rendered per request: the list changes whenever an admin publishes, and thumbnail URLs are signed
export const dynamic = "force-dynamic";

// The public catalogue. Returns null when the API cannot be reached.
async function getVideos(): Promise<Video[] | null> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/videos`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) return null;
    return res.json();
  } catch (error) {
    console.warn("Failed to fetch videos.", error);
    return null;
  }
}

export default async function Home() {
  const videos = await getVideos();

  return (
    <div className="min-h-screen flex flex-col bg-white text-gray-900 relative font-sans selection:bg-gray-900 selection:text-white">
      {/* Background Mesh & Grid */}
      <div className="fixed inset-0 bg-gradient-mesh opacity-80 z-0 pointer-events-none" />
      <div className="fixed inset-0 bg-grid opacity-100 z-0 pointer-events-none" />

      <main className="relative z-10 flex-1 w-full max-w-[1240px] mx-auto px-6 pt-14 pb-24">
        <header className="max-w-3xl mb-14">
          <p className="text-[10px] font-bold uppercase tracking-[0.4em] text-emerald-600 mb-4">Demo project</p>
          <h1 className="text-4xl md:text-6xl font-black tracking-tighter leading-[0.95] uppercase mb-6">
            Encrypted video streaming
          </h1>
          <p className="text-lg text-gray-600 font-medium leading-relaxed">
            Every video here is AES-128 encrypted HLS, served through signed CloudFront URLs. The key
            reaches your browser over a per-session ECDH handshake. Sign in with Google to play one.
          </p>
        </header>

        {videos ? (
          <Suspense>
            <VideoGallery videos={videos} />
          </Suspense>
        ) : (
          <div className="py-24 bg-white border border-gray-100 text-center">
            <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400">
              Videos could not be loaded. Please try again in a moment.
            </p>
          </div>
        )}
      </main>

      <footer className="relative z-10 border-t border-gray-100 bg-white">
        <div className="max-w-[1240px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-[10px] font-bold uppercase tracking-widest text-gray-400">
          <span>
            lms.<span className="text-amber-500">amberbisht</span> · a demo by Amber Bisht
          </span>
          <a
            href="https://github.com/Amber-bisht/aes128-lms-admin-lambda-nextjs"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-gray-900 transition-colors"
          >
            Source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
