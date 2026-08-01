/** @type {import('next').NextConfig} */
const API_URL = process.env.API_URL || "http://localhost:4000";

const nextConfig = {
  reactStrictMode: true,
  // `/api/*` is handled by app/api/[...path]/route.ts, which injects the API
  // key server-side. Rewrites cannot add headers, so they must not be used here
  // — a rewrite would forward the request unauthenticated and get a 401.
  // /health needs no credential, so a plain rewrite is still correct.
  async rewrites() {
    return [{ source: "/health", destination: `${API_URL}/health` }];
  },
};

module.exports = nextConfig;
