/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Agent SDK launches its own bundled Claude Code process; it must stay a real node_modules import, not be bundled.
  experimental: { serverComponentsExternalPackages: ["@anthropic-ai/claude-agent-sdk"] },
};

export default nextConfig;
