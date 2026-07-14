import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { listModels } from "@/lib/ai-providers";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ models: listModels() });
}
