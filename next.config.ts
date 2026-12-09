import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Not needed at runtime: no next/image optimisation (sharp/@img) and no TS
  // compiler in the server. Keeps the container image small.
  outputFileTracingExcludes: {
    '*': ['node_modules/@img/**', 'node_modules/sharp/**', 'node_modules/typescript/**'],
  },
};

export default nextConfig;
