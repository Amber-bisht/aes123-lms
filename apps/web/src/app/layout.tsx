import type { Metadata } from "next";
import { Inter, Outfit, Lato } from "next/font/google";
import "./globals.css";
import { Providers } from "./Providers";
import Navbar from "@/components/Navbar";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });
const lato = Lato({ subsets: ["latin"], weight: "700", variable: "--font-lato" });

export const metadata: Metadata = {
  title: "AES-128 LMS — AI-Powered Video Intelligence Platform",
  description:
    "Full-stack learning platform with AES-128 encrypted HLS streaming, MediaConvert, CloudFront signed URLs, ASR transcription, semantic vector search, and timestamp-grounded RAG Q&A.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${outfit.variable} ${lato.variable} font-sans antialiased text-gray-950 bg-white`}>
        <Providers>
          <Navbar />
          {children}
        </Providers>
      </body>
    </html>
  );
}
