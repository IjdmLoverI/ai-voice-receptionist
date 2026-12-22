import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["ws"],
};

export default nextConfig;
