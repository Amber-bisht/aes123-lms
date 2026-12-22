import { Suspense } from "react";
import { Lock, ShieldCheck, Sparkles } from "lucide-react";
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

      <main className="relative z-10 flex-1 w-full max-w-[1240px] mx-auto px-6 pt-8 pb-20">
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

        {/* Compact Architecture & Stack Showcase */}
        <div className="mt-12 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="bg-white border border-gray-200 p-5">
              <div className="flex items-center gap-2 mb-3">
                <Lock className="w-4 h-4 text-gray-900 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-gray-900">
                  1. Encrypted Adaptive HLS Pipeline
                </h2>
              </div>
              <ul className="space-y-1.5 text-xs text-gray-600 leading-relaxed">
                <li>
                  <strong className="text-gray-900">Presigned Direct Upload:</strong> Browser PUTs raw video straight to private raw S3 bucket (1h signed URL).
                </li>
                <li>
                  <strong className="text-gray-900">Single-Pass Lambda Processor:</strong> AWS Lambda (<code>lms-video-processor</code>) transcodes <strong>1080p + 480p AES-128 HLS</strong> (10s <code>.ts</code> chunks) to private processed S3 and extracts mono <strong>16 kHz MP3 audio</strong> in one pass.
                </li>
                <li>
                  <strong className="text-gray-900">Signed CDN Delivery:</strong> CloudFront OAC + Key Pair signed folder URLs (10 min TTL, auto-renewed at 60%).
                </li>
                <li>
                  <strong className="text-gray-900">ECDH Key Handshake:</strong> Browser &amp; API negotiate P-256 ECDH + HKDF; key is unwrapped in WebCrypto into a non-extractable key and decrypted inside a Web Worker.
                </li>
              </ul>
            </section>

            <section className="bg-white border border-gray-200 p-5">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-gray-900">
                  2. AI Video Intelligence (ai-service)
                </h2>
              </div>
              <ul className="space-y-1.5 text-xs text-gray-600 leading-relaxed">
                <li>
                  <strong className="text-gray-900">Webhook + Async Queue:</strong> Transcode completion triggers <code>ai-service</code> via internal webhook backed by a PostgreSQL <code>AIJob</code> queue (<code>SKIP LOCKED</code>).
                </li>
                <li>
                  <strong className="text-gray-900">Whisper ASR Flow:</strong> Splits extracted MP3 into 10-min chunks and transcribes with <strong>Groq <code>whisper-large-v3-turbo</code></strong> across 3 round-robin keys for segment timestamps.
                </li>
                <li>
                  <strong className="text-gray-900">Summary &amp; Chapters:</strong> <strong>NVIDIA NIM (<code>nemotron-3.5-lightning-30b-a3b</code>)</strong> segments transcripts into clickable chapters and summaries.
                </li>
                <li>
                  <strong className="text-gray-900">pgvector Semantic Search &amp; RAG Agent:</strong> 45s overlapping windows embedded via <strong>Jina <code>jina-embeddings-v3</code></strong> (Gemini fallback, 1024d HNSW) power search, cited RAG Q&amp;A, and multi-step tool-calling agent workflows.
                </li>
              </ul>
            </section>
          </div>

          <div className="bg-white border border-gray-200 px-4 py-3 flex items-center gap-2 text-xs text-gray-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong className="text-gray-900">Microservices:</strong> Next.js 16 · lms-service (Express 5) · ai-service · video-processor (Lambda) · PostgreSQL + pgvector
            </span>
          </div>
        </div>
      </main>

      <footer className="relative z-10 border-t border-gray-100 bg-white">
        <div className="max-w-[1240px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-[10px] font-bold uppercase tracking-widest text-gray-400">
          <span>
            lms.<span className="text-amber-500">amberbisht</span>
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
