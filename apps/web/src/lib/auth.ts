
import { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";

export const authOptions: NextAuthOptions = {
    providers: [
        GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID || "missing-during-build",
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || "missing-during-build",
        }),
    ],
    session: {
        strategy: "jwt",
    },
    pages: {
        signIn: "/",
    },
    callbacks: {
        async signIn({ user, account }) {
            if (account?.provider === "google" && account.id_token) {
                try {
                    // Exchange the Google ID token for the API's own JWT
                    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/google`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ token: account.id_token }),
                    });

                    const data = await res.json();

                    if (res.ok && data.token) {
                        // Attach app token to user object temporarily to persist in jwt callback
                        user.appToken = data.token;
                        user.role = data.user.role;
                        return true;
                    }
                    return false;
                } catch (e) {
                    console.error("Backend auth failed", e);
                    return false;
                }
            }
            return true;
        },
        async jwt({ token, user }) {
            if (user) {
                token.appToken = user.appToken;
                token.role = user.role;
            }
            return token;
        },
        async session({ session, token }) {
            if (session.user) {
                session.appToken = token.appToken;
                session.user.role = token.role;
            }
            return session;
        },
    },
};
