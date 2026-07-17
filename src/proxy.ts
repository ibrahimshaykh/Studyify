import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
  // Inngest (dev server locally, Inngest Cloud in production) calls this
  // endpoint to register and execute background functions. Clerk protecting
  // it redirected those server-to-server calls to the sign-in page, so no
  // function ever registered or ran and uploaded notes sat on
  // "Processing…" forever. The route authenticates its callers itself via
  // INNGEST_SIGNING_KEY request signatures.
  "/api/inngest(.*)",
]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
