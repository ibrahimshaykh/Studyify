import { Spotlight } from "@/components/aceternity/spotlight";
import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      <Spotlight className="left-1/2 top-[-15rem] h-280 w-280 -translate-x-1/2 opacity-40 dark:opacity-50" />
      <Link href="/" className="absolute left-6 top-6 text-lg font-semibold">
        Studify
      </Link>
      {children}
    </div>
  );
}
