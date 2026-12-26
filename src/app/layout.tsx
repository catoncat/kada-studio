import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Toaster } from "sonner";
import { isShiguangEdition } from "@/lib/edition";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  if (isShiguangEdition()) {
    return {
      title: "时光对望",
      description: "时光对望智能人像成片工作台",
    };
  }
  return {
    title: "KADA Studio",
    description: "KADA 原生桌面暗房与商业摄影后期工作台",
    manifest: "/manifest.json",
    icons: {
      icon: "/icon.svg",
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#18181A",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark h-full antialiased">
      <body className="h-full overflow-hidden flex flex-col bg-[#131315] text-[#E4E4E8] text-[12px] leading-[1.4] select-none selection:bg-[#C89352]/25 selection:text-[#E4E4E8]">
        {children}
        <Toaster
          theme="dark"
          position="top-center"
          offset={98}
          duration={1800}
          visibleToasts={1}
          toastOptions={{
            style: {
              background: "#1B1B1D",
              border: "1px solid #2E2E34",
              borderRadius: "3px",
              color: "#E4E4E8",
              fontSize: "12px",
              padding: "6px 12px",
              minHeight: "32px",
              boxShadow: "0 6px 20px rgba(0, 0, 0, 0.45)",
            },
          }}
        />
      </body>
    </html>
  );
}
