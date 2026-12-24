/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Agent SDK launches its own bundled Claude Code process; it must stay a real node_modules import, not be bundled.
  experimental: { serverComponentsExternalPackages: ["@anthropic-ai/claude-agent-sdk"] },
  webpack: (config) => {
    // Webpack assumes a node_modules package never changes unless its version does, so a re-vendored
    // trading-chart-react (same 0.1.0) kept being served from .next/cache. Track that one by its file contents.
    config.snapshot = { ...config.snapshot, managedPaths: [/^(.+?[\\/]node_modules[\\/])(?!trading-chart-react)/] };
    return config;
  },
};

export default nextConfig;
