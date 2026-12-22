"use client";

import AdminShell from "@/components/admin/AdminShell";
import AdminUsers from "@/components/admin/AdminUsers";

export default function AdminUsersPage() {
    return (
        <AdminShell active="users">
            {({ appToken }) => <AdminUsers appToken={appToken} />}
        </AdminShell>
    );
}
