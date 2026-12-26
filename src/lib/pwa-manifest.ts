import { isShiguangEdition } from "@/lib/edition";

export function buildWebManifest(): Record<string, unknown> {
  if (isShiguangEdition()) {
    return {
      id: "/",
      name: "时光对望",
      short_name: "时光对望",
      description: "时光对望智能人像成片工作台",
      lang: "zh-CN",
      start_url: "/",
      scope: "/",
      display: "standalone",
      orientation: "any",
      background_color: "#131315",
      theme_color: "#18181A",
      icons: [
        {
          src: "/shiguang/icons/icon-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/shiguang/icons/icon-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/shiguang/icons/icon-maskable-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
        {
          src: "/shiguang/icons/icon.svg",
          sizes: "any",
          type: "image/svg+xml",
          purpose: "any",
        },
      ],
    };
  }

  return {
    id: "/",
    name: "KADA Studio",
    short_name: "KADA",
    description: "KADA 原生桌面暗房与商业摄影后期工作台",
    lang: "zh-CN",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#131315",
    theme_color: "#18181A",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}

export function buildWebManifestResponse(): Response {
  return new Response(JSON.stringify(buildWebManifest(), null, 2), {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
