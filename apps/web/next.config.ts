import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@workhourtrack/contracts'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
