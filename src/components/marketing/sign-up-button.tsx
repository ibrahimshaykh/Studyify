"use client";

import { useRouter } from "next/navigation";
import { ShimmerButton } from "@/components/magicui/shimmer-button";

export function SignUpButton() {
  const router = useRouter();

  return (
    <ShimmerButton onClick={() => router.push("/sign-up")}>
      Get started for free
    </ShimmerButton>
  );
}
