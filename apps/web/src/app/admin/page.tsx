"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { Loader2 } from "lucide-react";
import AdminVideos from "@/components/admin/AdminVideos";
import AdminUsers from "@/components/admin/AdminUsers";

// The whole admin console: videos (upload, edit, publish, delete) and users.
// src/proxy.ts already keeps non-admins out; the check below covers a session that changes while the page is open.
export default function AdminPage() {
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

            <div className="max-w-[1240px] mx-auto px-6 pt-14 pb-32 relative z-10 space-y-20">
                <h1 className="text-5xl font-bold tracking-tighter uppercase text-gray-900 leading-none">Admin</h1>
                <AdminVideos appToken={session.appToken} userEmail={session.user.email ?? undefined} />
                <AdminUsers appToken={session.appToken} />
            </div>
        </div>
    );
}
