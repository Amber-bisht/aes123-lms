import { DefaultSession } from "next-auth";

type Role = "USER" | "ADMIN";

// Extra fields this app keeps on the NextAuth session (see src/lib/auth.ts)
declare module "next-auth" {
    interface Session {
        appToken?: string; // JWT issued by the API, sent as the Bearer token
        user: { role?: Role } & DefaultSession["user"];
    }

    interface User {
        appToken?: string;
        role?: Role;
    }
}

declare module "next-auth/jwt" {
    interface JWT {
        appToken?: string;
        role?: Role;
    }
}
