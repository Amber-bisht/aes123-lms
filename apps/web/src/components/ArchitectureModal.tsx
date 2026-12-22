"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Cpu, Layers, Lock, ShieldCheck, Sparkles, X } from "lucide-react";

export default function ArchitectureModal() {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpen(false);
        };
        document.addEventListener("keydown", onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.removeEventListener("keydown", onKey);
            document.body.style.overflow = prev;
        };
    }, [open]);

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-emerald-700 hover:text-gray-900 border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 transition-colors shrink-0"
            >
                <Layers className="w-3.5 h-3.5" />
                Architecture &amp; Stack
            </button>

            {open &&
                createPortal(
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Platform Architecture and Tech Stack"
                        className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm overflow-y-auto p-4 sm:p-8 flex items-start justify-center"
                        onClick={() => setOpen(false)}
                    >
                        <div
                            className="w-full max-w-4xl bg-white border border-gray-200 shadow-2xl my-6"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
                                <div className="flex items-center gap-2">
                                    <Cpu className="w-4 h-4 text-emerald-600" />
                                    <h2 className="text-sm font-black uppercase tracking-widest text-gray-900">
                                        System Architecture &amp; Engineering Stack
                                    </h2>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    aria-label="Close architecture modal"
                                    className="p-1.5 text-gray-400 hover:text-gray-900 transition-colors"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="p-6 space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    <section className="border border-gray-100 p-5 bg-gray-50/50">
                                        <div className="flex items-center gap-2 mb-3">
                                            <Lock className="w-4 h-4 text-gray-900" />
                                            <h3 className="text-xs font-bold uppercase tracking-widest text-gray-900">
                                                1. Encrypted Adaptive HLS Pipeline
                                            </h3>
                                        </div>
                                        <ul className="space-y-2 text-xs text-gray-600 leading-relaxed">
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

                                    <section className="border border-gray-100 p-5 bg-gray-50/50">
                                        <div className="flex items-center gap-2 mb-3">
                                            <Sparkles className="w-4 h-4 text-emerald-600" />
                                            <h3 className="text-xs font-bold uppercase tracking-widest text-gray-900">
                                                2. AI Video Intelligence (ai-service)
                                            </h3>
                                        </div>
                                        <ul className="space-y-2 text-xs text-gray-600 leading-relaxed">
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

                                <div className="border border-gray-100 p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                                    <div className="flex items-center gap-2 text-xs text-gray-600">
                                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                                        <span>
                                            Microservices: <strong className="text-gray-900">Next.js 16</strong> ·{" "}
                                            <strong className="text-gray-900">lms-service (Express 5)</strong> ·{" "}
                                            <strong className="text-gray-900">ai-service</strong> ·{" "}
                                            <strong className="text-gray-900">video-processor (Lambda)</strong> ·{" "}
                                            <strong className="text-gray-900">PostgreSQL + pgvector</strong>
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </>
    );
}
