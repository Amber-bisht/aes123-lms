
// Base URL of the API, including the /api prefix (e.g. https://api-lms.amberbisht.me/api)
export const API_URL = process.env.NEXT_PUBLIC_API_URL;

export class ApiError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }

    /** The app token is missing, expired or not allowed: the user has to sign in again. */
    get isAuthError() {
        return this.status === 401 || this.status === 403;
    }
}

/** JSON request to the API. Pass the session's appToken for routes that need a signed-in user. */
export async function api<T>(path: string, appToken?: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (appToken) headers.set("Authorization", `Bearer ${appToken}`);
    if (typeof init.body === "string") headers.set("Content-Type", "application/json");

    const res = await fetch(`${API_URL}${path}`, { ...init, headers });

    if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
            message = (await res.json()).error || message;
        } catch {
            // Not a JSON error body
        }
        throw new ApiError(res.status, message);
    }

    return res.json();
}
