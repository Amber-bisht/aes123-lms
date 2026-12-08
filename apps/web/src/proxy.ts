
import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

// /admin is for admins only. Everyone else is sent back to the home page.
export async function proxy(req: NextRequest) {
    const token = await getToken({ req });

    if (token?.role !== "ADMIN") {
        return NextResponse.redirect(new URL("/", req.url));
    }

    return NextResponse.next();
}

export const config = {
    matcher: ["/admin/:path*"],
};
