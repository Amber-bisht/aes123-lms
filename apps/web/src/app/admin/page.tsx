"use client";

import AdminShell from "@/components/admin/AdminShell";
import AdminVideos from "@/components/admin/AdminVideos";

export default function AdminPage() {
    return (
        <AdminShell active="videos">
            {({ appToken, userEmail }) => <AdminVideos appToken={appToken} userEmail={userEmail} />}
        </AdminShell>
    );
}
