// The chart renderer for Telegram (lib/chart-image.mjs) is a native module: load it from node_modules at run time.
export default { output: "standalone", experimental: { serverComponentsExternalPackages: ["@resvg/resvg-js"] } };
