import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import MarketingPage from "@/components/marketing/marketing-page";

export default async function Home() {
  const { userId } = await auth();
  if (userId) {
    redirect("/dashboard");
  }
  return <MarketingPage />;
}
