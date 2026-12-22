"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Loader2, Lock, Send, Sparkles, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, ApiError } from "@/lib/api";
import { AgentStep, TimestampCitation } from "@/types";

interface ChatMessage {
    role: "user" | "assistant";
    content: string;
    citations?: TimestampCitation[];
    steps?: AgentStep[];
}

interface VideoAIChatDrawerProps {
    videoId: string;
    videoTitle: string;
    signedIn: boolean;
    appToken?: string;
    onRequireAuth: () => void;
    onAuthError: () => void;
    onSeek: (seconds: number) => void;
    onClose: () => void;
}

export default function VideoAIChatDrawer({
    videoId,
    videoTitle,
    signedIn,
    appToken,
    onRequireAuth,
    onAuthError,
    onSeek,
    onClose
}: VideoAIChatDrawerProps) {
    const router = useRouter();
    const [agentMode, setAgentMode] = useState(false);
    const [question, setQuestion] = useState("");
    const [asking, setAsking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);

    const handleCitationClick = (c: TimestampCitation) => {
        if (c.videoId === videoId) {
            onSeek(c.startSec);
        } else {
            router.push(`/${c.videoSlug || c.videoId}?t=${Math.floor(c.startSec)}&ai=1`);
        }
    };

    const handleAsk = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = question.trim();
        if (!trimmed || asking) return;

        if (!signedIn || !appToken) {
            onRequireAuth();
            return;
        }

        const nextHistory = [...messages, { role: "user" as const, content: trimmed }];
        setMessages(nextHistory);
        setQuestion("");
        setError(null);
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
            setError(err instanceof Error ? err.message : "Unable to answer right now.");
        } finally {
            setAsking(false);
        }
    };

    return (
        <aside className="bg-white border border-gray-200 shadow-lg flex flex-col h-[540px] lg:h-[calc(100vh-7.5rem)] lg:sticky lg:top-24">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100 bg-gray-50/70">
                <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-gray-900 truncate">
                        Ask AI · {videoTitle}
                    </span>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close AI chat"
                    className="p-1 text-gray-400 hover:text-gray-900 transition-colors"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            <div className="px-4 py-2.5 border-b border-gray-100 flex items-center justify-between gap-2 bg-white">
                <span className="text-[10px] font-semibold text-gray-500">
                    {agentMode ? "All videos (Agent)" : "This video (RAG)"}
                </span>
                <button
                    type="button"
                    onClick={() => setAgentMode((v) => !v)}
                    className={`px-2.5 py-1 text-[9px] font-bold uppercase tracking-widest border transition-colors ${
                        agentMode
                            ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                            : "border-gray-200 text-gray-500 hover:border-gray-900 hover:text-gray-900"
                    }`}
                >
                    {agentMode ? "Agent: All Videos" : "Switch to All Videos"}
                </button>
            </div>

            {!signedIn ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
                    <Lock className="w-6 h-6 text-gray-300 mb-3" />
                    <p className="text-xs font-medium text-gray-500 mb-4 max-w-xs">
                        Sign in with Google to ask questions and jump to timestamped answers.
                    </p>
                    <button
                        type="button"
                        onClick={onRequireAuth}
                        className="bg-gray-900 text-white px-5 py-2.5 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 transition-colors"
                    >
                        Sign in with Google
                    </button>
                </div>
            ) : (
                <>
                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                        {messages.length === 0 && (
                            <div className="py-10 text-center">
                                <Bot className="w-6 h-6 text-gray-300 mx-auto mb-2" />
                                <p className="text-xs text-gray-400 max-w-xs mx-auto leading-relaxed">
                                    Ask any doubt about this video. Answers include clickable timestamps.
                                </p>
                            </div>
                        )}

                        {messages.map((msg, idx) => (
                            <div
                                key={idx}
                                className={`p-3 text-xs leading-relaxed ${
                                    msg.role === "user"
                                        ? "bg-gray-900 text-white ml-8"
                                        : "bg-gray-50 border border-gray-200 text-gray-800 mr-3"
                                }`}
                            >
                                <div className="[&_p]:mb-2 last:[&_p]:mb-0 [&_ul]:list-disc [&_ul]:pl-4">
                                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                                </div>
                                {msg.citations && msg.citations.length > 0 && (
                                    <div className="mt-2.5 pt-2 border-t border-gray-200/80 flex flex-wrap gap-1.5">
                                        {msg.citations.map((c, cIdx) => (
                                            <button
                                                key={cIdx}
                                                type="button"
                                                onClick={() => handleCitationClick(c)}
                                                title={c.quote}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-50 border border-emerald-200 text-emerald-800 hover:border-gray-900 transition-colors"
                                            >
                                                <span className="tabular-nums">{c.timestamp}</span>
                                                {c.videoId !== videoId && (
                                                    <span className="text-gray-600 truncate max-w-[110px]">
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
                            <div className="flex items-center gap-2 text-xs text-gray-400">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Thinking...
                            </div>
                        )}
                    </div>

                    {error && <p className="px-4 pb-2 text-xs font-medium text-red-600">{error}</p>}

                    <form onSubmit={handleAsk} className="p-3 border-t border-gray-100 flex gap-2 bg-white">
                        <input
                            type="text"
                            value={question}
                            onChange={(e) => setQuestion(e.target.value)}
                            placeholder="Ask a question..."
                            disabled={asking}
                            className="flex-1 border border-gray-200 px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                        />
                        <button
                            type="submit"
                            disabled={asking || !question.trim()}
                            className="bg-gray-900 text-white px-4 py-2 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 disabled:opacity-40 flex items-center gap-1.5"
                        >
                            <Send className="w-3.5 h-3.5" />
                            Ask
                        </button>
                    </form>
                </>
            )}
        </aside>
    );
}
