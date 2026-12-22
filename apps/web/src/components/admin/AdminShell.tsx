"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { Loader2, Users, Video } from "lucide-react";

interface AdminShellProps {
    active: "videos" | "users";
    children: (auth: { appToken: string; userEmail?: string }) => React.ReactNode;
}

export default function AdminShell({ active, children }: AdminShellProps) {
    const { data: session, status } = useSession();

    if (status === "loading") {
        return (
            <div className="min-h-screen flex items-center justify-center bg-white">
                <Loader2 className="w-8 h-8 animate-spin text-gray-300" />
            </div>
        );
    }

    if (session?.user?.role !== "ADMIN" || !session.appToken) {
        return (
            <div className="min-h-screen bg-white flex items-center justify-center px-6 text-center">
                <div>
                    <h1 className="text-4xl font-black mb-4 tracking-tight text-gray-900 uppercase">Admins only</h1>
                    <p className="text-gray-500 font-medium mb-10">Sign in with an admin account to manage videos.</p>
                    <Link
                        href="/"
                        className="inline-block bg-gray-900 text-white px-8 py-4 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 transition-colors"
                    >
                        Back to home
                    </Link>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-white text-gray-900 relative font-sans">
            <div className="fixed inset-0 bg-gradient-mesh opacity-80 z-0 pointer-events-none" />
            <div className="fixed inset-0 bg-grid opacity-100 z-0 pointer-events-none" />

            <div className="max-w-[1240px] mx-auto px-6 pt-12 pb-32 relative z-10">
                <div className="flex flex-wrap items-center justify-between gap-6 mb-10 pb-6 border-b border-gray-100">
                    <h1 className="text-4xl sm:text-5xl font-bold tracking-tighter uppercase text-gray-900 leading-none">
                        Admin
                    </h1>
                    <div className="flex items-center gap-2">
                        <Link
                            href="/admin"
                            className={`inline-flex items-center gap-2 px-5 py-2.5 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                                active === "videos"
                                    ? "bg-gray-900 text-white border-gray-900"
                                    : "bg-white text-gray-600 border-gray-200 hover:border-gray-900 hover:text-gray-900"
                            }`}
                        >
                            <Video className="w-3.5 h-3.5" />
                            Videos
                        </Link>
                        <Link
                            href="/admin/user"
                            className={`inline-flex items-center gap-2 px-5 py-2.5 text-[10px] font-bold uppercase tracking-widest border transition-colors ${
                                active === "users"
                                    ? "bg-gray-900 text-white border-gray-900"
                                    : "bg-white text-gray-600 border-gray-200 hover:border-gray-900 hover:text-gray-900"
                            }`}
                        >
                            <Users className="w-3.5 h-3.5" />
                            Users
                        </Link>
                    </div>
                </div>

                {children({ appToken: session.appToken, userEmail: session.user.email ?? undefined })}
            </div>
        </div>
    );
}
