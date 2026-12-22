"use client";

import { useEffect, useState } from "react";
import { Activity, AlertCircle, AlertTriangle, Calendar, Globe, Loader2, Mail, Monitor, PlayCircle, Shield, ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import { AdminUser } from "@/types";

interface UsersResponse {
    data: AdminUser[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
}

const headClass = "px-6 py-5 text-[10px] font-bold uppercase tracking-[0.3em] text-gray-400";

const riskColors = {
    LOW: "text-emerald-600 bg-emerald-50 border-emerald-100",
    MEDIUM: "text-amber-600 bg-amber-50 border-amber-100",
    HIGH: "text-red-600 bg-red-50 border-red-100",
};

// Rough account-sharing signal from the addresses and devices a user has played videos on.
// Everything here was recorded by the API; nothing comes from the viewer's browser.
function accessSummary(user: AdminUser) {
    const count = (values: (string | null)[]) => new Set(values.filter(Boolean)).size || 1;

    const devices = count(user.ipLogs.map((log) => log.deviceFingerprint));
    const ips = count(user.ipLogs.map((log) => log.ip));

    let risk: keyof typeof riskColors = "LOW";
    if (devices > 2 || user.flags.length > 0) risk = "HIGH";
    else if (devices === 2 || ips > 3) risk = "MEDIUM";

    return { devices, ips, risk };
}

export default function AdminUsers({ appToken }: { appToken: string }) {
    const [page, setPage] = useState(1);
    const [result, setResult] = useState<UsersResponse | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;

        api<UsersResponse>(`/admin/users?page=${page}&limit=20`, appToken)
            .then((data) => {
                if (cancelled) return;
                setResult(data);
                setError(null);
            })
            .catch((err: unknown) => {
                if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load users");
            });

        return () => {
            cancelled = true;
        };
    }, [appToken, page]);

    const users = result?.data ?? [];
    const totalPages = result?.pagination.totalPages ?? 1;

    return (
        <section>
            <div className="flex items-baseline justify-between mb-8">
                <h2 className="text-2xl font-bold uppercase tracking-tighter text-gray-900">Users</h2>
                {result && (
                    <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                        {result.pagination.total} total
                    </span>
                )}
            </div>

            {error && (
                <p className="mb-6 flex items-center gap-2 text-xs font-medium text-red-600">
                    <AlertCircle className="w-4 h-4" />
                    {error}
                </p>
            )}

            <div className="bg-white border border-gray-100 shadow-sm overflow-hidden">
                {result === null && !error ? (
                    <div className="py-16 flex justify-center">
                        <Loader2 className="w-6 h-6 animate-spin text-gray-300" />
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-gray-100 bg-gray-50">
                                    <th className={headClass}>User</th>
                                    <th className={headClass}>Security flags</th>
                                    <th className={headClass}>Access history</th>
                                    <th className={headClass}>Role</th>
                                    <th className={headClass}>Joined</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {users.map((user) => {
                                    const { devices, ips, risk } = accessSummary(user);
                                    const latest = user.ipLogs[0];
                                    const isMobile = latest?.userAgent?.toLowerCase().includes("mobile");

                                    return (
                                        <tr key={user.id} className="align-top">
                                            <td className="px-6 py-5">
                                                <p className="text-sm font-bold text-gray-900 uppercase tracking-tight mb-1.5">
                                                    {user.email.split("@")[0]}
                                                </p>
                                                <div className="flex items-center gap-2 text-gray-400">
                                                    <Mail className="w-3 h-3" />
                                                    <span className="text-[10px] font-bold tracking-wide">{user.email}</span>
                                                </div>
                                                {typeof user.aiMessageCount === "number" && (
                                                    <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">
                                                        AI msgs: <span className="text-gray-700 tabular-nums">{user.aiMessageCount}</span> / 100
                                                    </p>
                                                )}
                                            </td>

                                            <td className="px-6 py-5">
                                                {user.flags.length > 0 ? (
                                                    <div className="inline-flex items-center gap-2 text-red-600 bg-red-50 border border-red-100 px-3 py-2">
                                                        <AlertTriangle className="w-3 h-3" />
                                                        <span className="text-[9px] font-bold uppercase tracking-widest">{user.flags[0].type}</span>
                                                        <span className="text-[8px] font-bold bg-red-600 text-white px-1.5 py-0.5">{user.flags.length}</span>
                                                    </div>
                                                ) : (
                                                    <div className="inline-flex items-center gap-2 text-gray-300 border border-gray-100 px-3 py-2">
                                                        <Shield className="w-3 h-3" />
                                                        <span className="text-[9px] font-bold uppercase tracking-widest">Clear</span>
                                                    </div>
                                                )}
                                            </td>

                                            <td className="px-6 py-5">
                                                {latest ? (
                                                    <div className="flex flex-col gap-2.5">
                                                        <div className={`flex items-center gap-2 w-fit px-3 py-1 border border-dashed font-black text-[9px] uppercase tracking-widest ${riskColors[risk]}`}>
                                                            {risk === "HIGH" ? <ShieldAlert className="w-3 h-3" /> : risk === "MEDIUM" ? <Activity className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
                                                            {risk} risk
                                                        </div>
                                                        <div className="flex items-center gap-2 text-gray-900">
                                                            <PlayCircle className="w-3 h-3 text-gray-400" />
                                                            <span className="text-[10px] font-bold uppercase tracking-tight">
                                                                {user.sessionsLast24h} session{user.sessionsLast24h === 1 ? "" : "s"} in 24h
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-4 text-gray-500">
                                                            <div className="flex items-center gap-1.5">
                                                                {isMobile ? <Smartphone className="w-3 h-3" /> : <Monitor className="w-3 h-3" />}
                                                                <span className="text-[9px] font-bold uppercase tracking-widest">
                                                                    {devices} device{devices > 1 ? "s" : ""}
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center gap-1.5 border-l border-gray-100 pl-4">
                                                                <Globe className="w-3 h-3" />
                                                                <span className="text-[9px] font-bold uppercase tracking-widest">
                                                                    {ips} IP{ips > 1 ? "s" : ""}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <span className="text-[9px] font-bold uppercase tracking-widest text-gray-300">No playback yet</span>
                                                )}
                                            </td>

                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-2">
                                                    <Shield className={`w-4 h-4 ${user.role === "ADMIN" ? "text-blue-600" : "text-gray-300"}`} />
                                                    <span className={`text-[10px] font-bold uppercase tracking-widest ${user.role === "ADMIN" ? "text-blue-600" : "text-gray-400"}`}>
                                                        {user.role}
                                                    </span>
                                                </div>
                                            </td>

                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-2 text-gray-400">
                                                    <Calendar className="w-3 h-3" />
                                                    <span className="text-[9px] font-bold uppercase tracking-widest tabular-nums">
                                                        {new Date(user.createdAt).toLocaleDateString()}
                                                    </span>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {result && users.length === 0 && (
                    <p className="py-16 text-center text-[10px] font-bold uppercase tracking-widest text-gray-400">
                        No users yet. They appear here after their first sign-in.
                    </p>
                )}

                {totalPages > 1 && (
                    <div className="flex justify-between items-center px-6 py-5 border-t border-gray-100 bg-gray-50">
                        <button
                            disabled={page === 1}
                            onClick={() => setPage((current) => Math.max(1, current - 1))}
                            className="px-5 py-2.5 bg-white border border-gray-200 text-[10px] font-bold uppercase tracking-widest text-gray-900 disabled:opacity-50 hover:bg-gray-100 transition-colors"
                        >
                            Previous
                        </button>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                            Page {page} of {totalPages}
                        </span>
                        <button
                            disabled={page === totalPages}
                            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                            className="px-5 py-2.5 bg-white border border-gray-200 text-[10px] font-bold uppercase tracking-widest text-gray-900 disabled:opacity-50 hover:bg-gray-100 transition-colors"
                        >
                            Next
                        </button>
                    </div>
                )}
            </div>
        </section>
    );
}
