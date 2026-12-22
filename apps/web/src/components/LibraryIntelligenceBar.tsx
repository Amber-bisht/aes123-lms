"use client";

import { useState } from "react";
import { Bot, Loader2, Search, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, ApiError } from "@/lib/api";
import { AgentStep, SemanticSearchResult, TimestampCitation } from "@/types";

interface LibraryIntelligenceBarProps {
    appToken?: string;
    signedIn: boolean;
    onRequireAuth: () => void;
    onJumpToTimestamp: (videoSlugOrId: string, seconds: number) => void;
}

export default function LibraryIntelligenceBar({
    appToken,
    signedIn,
    onRequireAuth,
    onJumpToTimestamp
}: LibraryIntelligenceBarProps) {
    const [mode, setMode] = useState<"search" | "agent">("search");
    const [query, setQuery] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [searchResults, setSearchResults] = useState<SemanticSearchResult[] | null>(null);
    const [agentAnswer, setAgentAnswer] = useState<{
        answer: string;
        citations: TimestampCitation[];
        steps: AgentStep[];
    } | null>(null);

    const clearResults = () => {
        setSearchResults(null);
        setAgentAnswer(null);
        setError(null);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = query.trim();
        if (trimmed.length < 2 || busy) return;

        if (!signedIn || !appToken) {
            onRequireAuth();
            return;
        }

        setBusy(true);
        setError(null);

        try {
            if (mode === "search") {
                const res = await api<{ results: SemanticSearchResult[] }>(
                    `/ai/search?q=${encodeURIComponent(trimmed)}&limit=6`,
                    appToken
                );
                setSearchResults(res.results);
                setAgentAnswer(null);
            } else {
                const res = await api<{ answer: string; citations: TimestampCitation[]; steps: AgentStep[] }>(
                    "/ai/agent/ask",
                    appToken,
                    {
                        method: "POST",
                        body: JSON.stringify({ question: trimmed })
                    }
                );
                setAgentAnswer(res);
                setSearchResults(null);
            }
        } catch (err: unknown) {
            if (err instanceof ApiError && err.isAuthError) {
                onRequireAuth();
                return;
            }
            setError(err instanceof Error ? err.message : "Request failed");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mb-10">
            <form
                onSubmit={handleSubmit}
                className="flex flex-col sm:flex-row bg-white border border-gray-200 focus-within:border-gray-900 transition-colors"
            >
                <div className="flex items-center border-b sm:border-b-0 sm:border-r border-gray-100 p-1.5 gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => {
                            setMode("search");
                            clearResults();
                        }}
                        className={`flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-widest transition-colors ${
                            mode === "search" ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-900"
                        }`}
                    >
                        <Search className="w-3.5 h-3.5" />
                        Search
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setMode("agent");
                            clearResults();
                        }}
                        className={`flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-widest transition-colors ${
                            mode === "agent" ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-900"
                        }`}
                    >
                        <Bot className="w-3.5 h-3.5" />
                        Ask AI
                    </button>
                </div>

                <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={
                        mode === "search"
                            ? "Search spoken moments across videos..."
                            : "Ask a question across all videos..."
                    }
                    className="flex-1 px-4 py-3 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none bg-transparent"
                />

                <button
                    type="submit"
                    disabled={busy || query.trim().length < 2}
                    className="bg-gray-900 text-white px-6 py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 shrink-0"
                >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {busy ? "Thinking" : mode === "search" ? "Find" : "Ask"}
                </button>
            </form>

            {error && <p className="mt-3 text-xs font-medium text-red-600">{error}</p>}

            {searchResults && (
                <div className="mt-4 bg-white border border-gray-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                            {searchResults.length} match{searchResults.length === 1 ? "" : "es"}
                        </span>
                        <button
                            type="button"
                            onClick={clearResults}
                            aria-label="Clear search results"
                            className="text-gray-400 hover:text-gray-900 p-1"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                    {searchResults.length === 0 ? (
                        <p className="text-xs text-gray-500">No matching transcript moments found.</p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {searchResults.map((hit) => (
                                <button
                                    key={hit.chunkId}
                                    type="button"
                                    onClick={() => onJumpToTimestamp(hit.videoSlug || hit.videoId, hit.startSec)}
                                    className="text-left border border-gray-100 hover:border-gray-900 p-4 transition-colors"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-1.5">
                                        <span className="text-xs font-bold uppercase tracking-tight text-gray-900 truncate">
                                            {hit.videoTitle}
                                        </span>
                                        <span className="text-[10px] font-bold tabular-nums text-emerald-700 shrink-0">
                                            {hit.timestamp}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-600 line-clamp-2 leading-relaxed">{hit.snippet}</p>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {agentAnswer && (
                <div className="mt-4 bg-white border border-gray-200 p-5">
                    <div className="flex items-center justify-between mb-3">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                            AI Answer
                        </span>
                        <button
                            type="button"
                            onClick={clearResults}
                            aria-label="Clear AI answer"
                            className="text-gray-400 hover:text-gray-900 p-1"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="text-sm leading-relaxed text-gray-800 [&_p]:mb-3 last:[&_p]:mb-0 [&_ul]:list-disc [&_ul]:pl-5">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{agentAnswer.answer}</ReactMarkdown>
                    </div>

                    {agentAnswer.citations.length > 0 && (
                        <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap gap-2">
                            {agentAnswer.citations.map((c, idx) => (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => onJumpToTimestamp(c.videoSlug || c.videoId, c.startSec)}
                                    title={c.quote}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider bg-gray-50 border border-gray-200 text-gray-800 hover:border-gray-900 transition-colors"
                                >
                                    <span className="text-emerald-700 tabular-nums">{c.timestamp}</span>
                                    <span className="truncate max-w-[180px]">{c.videoTitle}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
