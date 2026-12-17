import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Public routes include "/", Clerk auth routes, and "/api/webhooks/razorpay"
// (which is verified via HMAC X-Razorpay-Signature instead of Clerk JWTs).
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