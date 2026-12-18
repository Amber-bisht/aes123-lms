"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, Bot, Clock, Loader2, Search, Send, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, ApiError } from "@/lib/api";
import { AgentStep, TimestampCitation, VideoIntelligence } from "@/types";

interface VideoIntelligencePanelProps {
    videoId: string;
    appToken: string;
    currentTime: number;
    onSeek: (seconds: number) => void;
    onSwitchVideo?: (videoId: string, seconds?: number) => void;
    onAuthError: () => void;
}

interface ChatMessage {
    role: "user" | "assistant";
    content: string;
    citations?: TimestampCitation[];
    steps?: AgentStep[];
}

const formatTime = (seconds: number): string => {
    const safe = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

export default function VideoIntelligencePanel({
    videoId,
    appToken,
    currentTime,
    onSeek,
    onSwitchVideo,
    onAuthError
}: VideoIntelligencePanelProps) {
    const [tab, setTab] = useState<"summary" | "transcript" | "ask">("summary");
    const [intel, setIntel] = useState<VideoIntelligence | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [transcriptQuery, setTranscriptQuery] = useState("");

    const [agentMode, setAgentMode] = useState(false);
    const [question, setQuestion] = useState("");
    const [asking, setAsking] = useState(false);
    const [askError, setAskError] = useState<string | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);

    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const fetchIntel = () => {
            api<VideoIntelligence>(`/ai/videos/${videoId}`, appToken)
                .then((data) => {
                    if (cancelled) return;
                    setIntel(data);
                    setLoading(false);
                    setLoadError(null);
                    if (data.aiStatus === "PENDING" || data.aiStatus === "PROCESSING") {
                        timer = setTimeout(fetchIntel, 8000);
                    }
                })
                .catch((err: unknown) => {
                    if (cancelled) return;
                    if (err instanceof ApiError && err.isAuthError) {
                        onAuthError();
                        return;
                    }
                    setLoading(false);
                    setLoadError(err instanceof Error ? err.message : "Could not load AI insights");
                });
        };

        fetchIntel();
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoId, appToken]);

    const filteredSegments = useMemo(() => {
        if (!intel) return [];
        const q = transcriptQuery.trim().toLowerCase();
        if (!q) return intel.segments;
        return intel.segments.filter((s) => s.text.toLowerCase().includes(q));
    }, [intel, transcriptQuery]);

    const handleCitationClick = (c: TimestampCitation) => {
        if (c.videoId === videoId) {
            onSeek(c.startSec);
        } else if (onSwitchVideo) {
            onSwitchVideo(c.videoId, c.startSec);
        }
    };

    const handleAsk = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = question.trim();
        if (!trimmed || asking) return;

        const nextHistory = [...messages, { role: "user" as const, content: trimmed }];
        setMessages(nextHistory);
        setQuestion("");
        setAskError(null);
        setAsking(true);

        try {
            const historyPayload = nextHistory.slice(-6).map(({ role, content }) => ({ role, content }));
            if (agentMode) {
                const res = await api<{ answer: string; citations: TimestampCitation[]; steps: AgentStep[] }>(
                    "/ai/agent/ask",
                    appToken,
                    {
                        method: "POST",
                        body: JSON.stringify({ question: trimmed, videoId, history: historyPayload })
                    }
                );
                setMessages((prev) => [
                    ...prev,
                    { role: "assistant", content: res.answer, citations: res.citations, steps: res.steps }
                ]);
            } else {
                const res = await api<{ answer: string; citations: TimestampCitation[] }>(
                    `/ai/videos/${videoId}/ask`,
                    appToken,
                    {
                        method: "POST",
                        body: JSON.stringify({ question: trimmed, history: historyPayload })
                    }
                );
                setMessages((prev) => [
                    ...prev,
                    { role: "assistant", content: res.answer, citations: res.citations }
                ]);
            }
        } catch (err: unknown) {
            if (err instanceof ApiError && err.isAuthError) {
                onAuthError();
                return;
            }
            setAskError(err instanceof Error ? err.message : "Failed to get AI response");
        } finally {
            setAsking(false);
        }
    };

    return (
        <div className="mt-8 border border-white/10 bg-white/[0.03]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-white">
                        Video Intelligence
                    </span>
                    {intel && (
                        <span className="text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 border border-white/15 text-white/60">
                            {intel.aiStatus === "READY"
                                ? "Indexed"
                                : intel.aiStatus === "PROCESSING" || intel.aiStatus === "PENDING"
                                    ? "Indexing..."
                                    : intel.aiStatus === "FAILED"
                                        ? "AI Failed"
                                        : "Not Indexed"}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-1">
                    {(
                        [
                            { id: "summary", label: "Summary & Chapters", icon: BookOpen },
                            { id: "transcript", label: "Transcript", icon: Clock },
                            { id: "ask", label: "Ask AI", icon: Bot }
                        ] as const
                    ).map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            onClick={() => setTab(id)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-colors ${
                                tab === id
                                    ? "bg-white text-gray-900"
                                    : "text-white/60 hover:text-white hover:bg-white/10"
                            }`}
                        >
                            <Icon className="w-3.5 h-3.5" />
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="p-5">
                {loading ? (
                    <div className="py-10 flex items-center justify-center gap-3 text-white/50 text-xs uppercase tracking-widest">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading video intelligence
                    </div>
                ) : loadError ? (
                    <p className="text-xs text-white/50">{loadError}</p>
                ) : !intel ? null : tab === "summary" ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div>
                            <h3 className="text-[10px] font-bold uppercase tracking-widest text-white/40 mb-3">
                                AI Summary
                            </h3>
                            {intel.summary ? (
                                <div className="text-sm leading-relaxed text-white/80 [&_li]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5">
                                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{intel.summary}</ReactMarkdown>
                                </div>
                            ) : (
                                <p className="text-xs text-white/40">
                                    {intel.aiStatus === "PENDING" || intel.aiStatus === "PROCESSING"
                                        ? "Generating ASR transcript, summary, and chapters in the background..."
                                        : "Summary is not available yet for this video."}
                                </p>
                            )}
                        </div>

                        <div>
                            <h3 className="text-[10px] font-bold uppercase tracking-widest text-white/40 mb-3">
                                Chapters ({intel.chapters.length})
                            </h3>
                            {intel.chapters.length === 0 ? (
                                <p className="text-xs text-white/40">No chapters generated yet.</p>
                            ) : (
                                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                                    {intel.chapters.map((chapter) => {
                                        const active =
                                            currentTime >= chapter.startSec && currentTime < chapter.endSec;
                                        return (
                                            <button
                                                key={chapter.id}
                                                onClick={() => onSeek(chapter.startSec)}
                                                className={`w-full text-left p-3 border transition-colors ${
                                                    active
                                                        ? "border-emerald-400/60 bg-emerald-400/10"
                                                        : "border-white/10 hover:border-white/30 hover:bg-white/5"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2 mb-1">
                                                    <span className="text-xs font-bold text-white">{chapter.title}</span>
                                                    <span className="text-[10px] font-bold tabular-nums text-emerald-400 shrink-0">
                                                        {formatTime(chapter.startSec)}
                                                    </span>
                                                </div>
                                                {chapter.summary && (
                                                    <p className="text-xs text-white/60 leading-relaxed">
                                                        {chapter.summary}
                                                    </p>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                ) : tab === "transcript" ? (
                    <div>
                        <div className="relative mb-4">
                            <Search className="w-4 h-4 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={transcriptQuery}
                                onChange={(e) => setTranscriptQuery(e.target.value)}
                                placeholder="Filter spoken transcript..."
                                className="w-full bg-white/5 border border-white/15 pl-9 pr-4 py-2 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/40"
                            />
                        </div>

                        {filteredSegments.length === 0 ? (
                            <p className="text-xs text-white/40 py-6 text-center">
                                {intel.segments.length === 0
                                    ? "Transcript is not ready yet."
                                    : "No transcript lines match your filter."}
                            </p>
                        ) : (
                            <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                                {filteredSegments.map((seg) => {
                                    const active = currentTime >= seg.startSec && currentTime < seg.endSec;
                                    return (
                                        <button
                                            key={seg.id}
                                            onClick={() => onSeek(seg.startSec)}
                                            className={`w-full text-left flex items-start gap-3 px-3 py-2 text-xs transition-colors ${
                                                active
                                                    ? "bg-emerald-400/15 text-white"
                                                    : "hover:bg-white/5 text-white/75"
                                            }`}
                                        >
                                            <span className="font-bold tabular-nums text-emerald-400 shrink-0 pt-0.5">
                                                {formatTime(seg.startSec)}
                                            </span>
                                            <span className="leading-relaxed">{seg.text}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ) : (
                    <div>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                            <p className="text-xs text-white/60">
                                {agentMode
                                    ? "Multi-step AI Agent searches across all videos, chapters, and transcript windows."
                                    : "RAG Q&A grounded in this video's transcript with timestamp citations."}
                            </p>
                            <button
                                type="button"
                                onClick={() => setAgentMode((v) => !v)}
                                className={`px-3 py-1 text-[9px] font-bold uppercase tracking-widest border transition-colors ${
                                    agentMode
                                        ? "border-emerald-400 bg-emerald-400/15 text-emerald-300"
                                        : "border-white/20 text-white/60 hover:text-white"
                                }`}
                            >
                                {agentMode ? "Agent Mode: All Videos" : "Scoped: This Video"}
                            </button>
                        </div>

                        <div className="space-y-3 max-h-72 overflow-y-auto mb-4 pr-1">
                            {messages.length === 0 && (
                                <p className="text-xs text-white/40 py-6 text-center">
                                    Ask anything about the video — answers include clickable timestamps.
                                </p>
                            )}
                            {messages.map((msg, idx) => (
                                <div
                                    key={idx}
                                    className={`p-3 text-xs leading-relaxed ${
                                        msg.role === "user"
                                            ? "bg-white/10 text-white ml-8"
                                            : "bg-black/40 border border-white/10 text-white/85 mr-4"
                                    }`}
                                >
                                    {msg.steps && msg.steps.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mb-2">
                                            {msg.steps.map((step, sIdx) => (
                                                <span
                                                    key={sIdx}
                                                    className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 bg-white/5 border border-white/10 text-white/50"
                                                >
                                                    {step.tool}: {step.detail}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    <div className="[&_p]:mb-2 last:[&_p]:mb-0 [&_ul]:list-disc [&_ul]:pl-4">
                                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                                    </div>
                                    {msg.citations && msg.citations.length > 0 && (
                                        <div className="mt-3 pt-2 border-t border-white/10 flex flex-wrap gap-2">
                                            {msg.citations.map((c, cIdx) => (
                                                <button
                                                    key={cIdx}
                                                    type="button"
                                                    onClick={() => handleCitationClick(c)}
                                                    title={c.quote}
                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                                                >
                                                    <span>{c.timestamp}</span>
                                                    {c.videoId !== videoId && (
                                                        <span className="text-white/70 truncate max-w-[140px]">
                                                            · {c.videoTitle}
                                                        </span>
                                                    )}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ))}
                            {asking && (
                                <div className="flex items-center gap-2 text-xs text-white/50">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    Retrieving transcript context...
                                </div>
                            )}
                        </div>

                        {askError && <p className="text-xs text-red-400 mb-3">{askError}</p>}

                        <form onSubmit={handleAsk} className="flex gap-2">
                            <input
                                type="text"
                                value={question}
                                onChange={(e) => setQuestion(e.target.value)}
                                placeholder={
                                    agentMode
                                        ? "Ask the AI agent across all videos..."
                                        : "Ask a question about this video..."
                                }
                                disabled={asking}
                                className="flex-1 bg-white/5 border border-white/15 px-3 py-2 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/40"
                            />
                            <button
                                type="submit"
                                disabled={asking || !question.trim()}
                                className="px-4 py-2 bg-white text-gray-900 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-200 disabled:opacity-40 flex items-center gap-1.5"
                            >
                                <Send className="w-3.5 h-3.5" />
                                Ask
                            </button>
                        </form>
                    </div>
                )}
            </div>
        </div>
    );
}
