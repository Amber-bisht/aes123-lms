import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// A baseline policy: no framing, no plugins, no foreign scripts. Inline scripts stay allowed
// because Next.js injects them; video segments and the API are fetched over HTTPS from other origins.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${isDev ? " http:" : ""}`,
  "media-src 'self' blob:",
  `connect-src 'self' https:${isDev ? " http: ws:" : ""}`,
  "worker-src 'self' blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // The site never uses next/image, so the image optimizer endpoint is switched off
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  async redirects() {
    // Pages that existed before the site became a single page
    return [
      { source: '/courses', destination: '/', permanent: true },
      { source: '/dashboard', destination: '/', permanent: true },
      { source: '/admin/user', destination: '/admin', permanent: true },
      { source: '/admin/users', destination: '/admin', permanent: true },
    ];
  },
};

export default nextConfig;
