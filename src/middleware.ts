import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Public routes include "/", Clerk auth routes, "/api/webhooks/razorpay"
// (verified via X-Razorpay-Signature), "/api/jobs/(.*)" (verified via
// Upstash-Signature), and "/api/cron/(.*)" (verified via CRON_SECRET).
const isProtectedRoute = createRouteMatcher([
    "/studio(.*)",
    "/orders(.*)",
    "/profile(.*)",
]);

export default clerkMiddleware(async (auth, req) => {
    if (isProtectedRoute(req)) {
        await auth.protect();
    }
});

export const config = {
    matcher: [
        "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpg|jpeg|png|gif|svg|ttf|woff2?|ico)).*)",
        "/(api|trpc)(.*)",
    ],
};