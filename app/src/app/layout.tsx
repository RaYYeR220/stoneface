import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "Stoneface: poker nobody can see",
  description:
    "No-limit hold'em on Sepolia where cards are dealt, held and judged under encryption. Losing hands stay hidden. Bots play cards nobody can see.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
