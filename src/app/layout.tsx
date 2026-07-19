import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/providers/theme-provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// metadataBase: the live production domain — update when a custom domain
// is connected in Vercel.
export const metadata: Metadata = {
  metadataBase: new URL("https://studyify-mu.vercel.app"),
  title: {
    default: "Studify — Your AI-powered study companion",
    template: "%s · Studify",
  },
  description:
    "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
  openGraph: {
    title: "Studify — Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
    url: "https://studyify-mu.vercel.app",
    siteName: "Studify",
    images: ["/og-image.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Studify — Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
    images: ["/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider afterSignOutUrl="/">
      <html
        lang="en"
        className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
        suppressHydrationWarning
      >
        <body className="min-h-full flex flex-col">
          <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
            {children}
          </ThemeProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
