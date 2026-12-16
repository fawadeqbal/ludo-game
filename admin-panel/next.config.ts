import type { NextConfig } from "next";

/**
 * Built as plain files (no server) into ../admin, served by GitHub Pages at
 * gamenight.fawadiqbal.dev/admin/. Every rule is enforced in the database's
 * admin_* functions, so the panel needs no server of its own.
 */
const nextConfig: NextConfig = {
  output: "export",
  basePath: "/admin",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  env: { NEXT_PUBLIC_BASE_PATH: "/admin" },
};

export default nextConfig;
