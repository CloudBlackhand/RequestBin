import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@requestbin/shared'],
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: ['127.0.0.1'],
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
