import type { NextConfig } from "next";
import { OPEN_LIBRARY_COVER_HOST } from "./lib/cover";

const nextConfig: NextConfig = {
  // Local auth accepts both 127.0.0.1:3000 and localhost:3000 (REQUEST_HOSTS).
  allowedDevOrigins: ["127.0.0.1"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: OPEN_LIBRARY_COVER_HOST,
        pathname: "/**",
      },
    ],
  },
};

export default nextConfig;
