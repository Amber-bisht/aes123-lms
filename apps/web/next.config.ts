import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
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
