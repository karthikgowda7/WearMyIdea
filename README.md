# WearMyIdea

Full-stack AI-powered custom t-shirt platform. Users describe an idea in plain text, AI generates print-ready artwork, and the finished garment is printed and delivered — end to end.

**Live:** [wear-my-idea.vercel.app](https://wear-my-idea.vercel.app)

---

## How It Works

```
User prompt → Gemini (prompt engineering) → Pollinations (image gen) → Cloudinary (hosting + bg removal) → Interactive mockup preview → Razorpay checkout → Printrove fulfillment API → Delivered
```

1. User enters a text description (e.g. *"samurai cat under cherry blossoms"*)
2. **Gemini 2.5 Flash** rewrites the prompt into a DTG-optimized image generation prompt
3. **Pollinations API** generates the artwork with automatic background isolation
4. Image is uploaded to **Cloudinary** with AI background removal queued
5. User previews the design on a **real-time t-shirt mockup** — drag, resize, place on front/back
6. User selects color (White/Black), size (S–XL), enters shipping details
7. **Razorpay** processes the payment with server-side signature verification
8. **Printrove** fulfillment API receives the order — design upload, order creation, tracking

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15 (App Router, React 19) |
| Auth | Clerk |
| Database | PostgreSQL (Neon) via Prisma ORM |
| AI — Prompt Enhancement | Google Gemini 2.5 Flash |
| AI — Image Generation | Pollinations (Flux/Turbo models) |
| Image Processing | Cloudinary (hosting, AI background removal) |
| Payments | Razorpay (server-side signature verification) |
| Fulfillment | Printrove API (DTG print-on-demand) |
| Styling | Tailwind CSS 4 |
| Deployment | Vercel |

---

## Architecture

```
src/
├── app/
│   ├── page.tsx                    # Landing page
│   ├── studio/page.tsx             # Design studio (prompt → generate → preview → buy)
│   ├── orders/page.tsx             # Order history with mockup preview + retry
│   ├── profile/page.tsx            # User profile & saved shipping address
│   └── api/
│       ├── generate-design/        # Gemini prompt enhancement → Pollinations → Cloudinary
│       ├── design-bg-status/       # Polls Cloudinary for background removal completion
│       ├── create-order/           # Creates Razorpay order
│       ├── verify-payment/         # Verifies signature → saves order → Printrove fulfillment
│       ├── retry-fulfillment/      # Retries failed Printrove orders (idempotent)
│       ├── orders/                 # Fetches user's order history
│       ├── profile/                # GET/PUT user profile & address
│       └── printrove-stock/        # Real-time stock availability from Printrove catalog
├── components/
│   ├── ProductDesigner.tsx         # Interactive design placement (drag/resize on mockup)
│   ├── TShirtPreview.tsx           # Real-time t-shirt mockup renderer
│   └── OrderMockupModal.tsx        # Post-order mockup preview with front/back toggle
├── lib/
│   ├── prisma.ts                   # Prisma client (Neon serverless adapter)
│   ├── cloudinary.ts               # Upload pipeline with retry + bg removal
│   ├── printrove.ts                # Token auth, design upload, order creation
│   ├── printrove-variants.ts       # Color/size → variant ID mapping
│   ├── razorpay.ts                 # Razorpay client
│   └── constants.ts                # Print area calibration (4680×5880px at 300 DPI)
└── prisma/
    └── schema.prisma               # User, Design, Order models
```

---

## Key Engineering Decisions

- **Two-phase background removal**: Cloudinary AI bg removal is async (5–30s). Instead of blocking the API route (Vercel's 60s limit), the design is saved immediately and the client polls a lightweight status endpoint every 5s.

- **Multi-model fallback**: Gemini prompt enhancement cascades through `gemini-2.5-flash → gemini-2.0-flash → gemini-2.0-flash-lite`. Image generation cascades through Pollinations Turbo → Flux → default model → reduced resolution.

- **Resilient fulfillment**: Payment and fulfillment are decoupled. If Printrove fails (e.g. insufficient credits), the payment still succeeds and the error is persisted. Users can retry fulfillment from the orders page.

- **Normalized design placement**: The interactive mockup designer stores positions as normalized `[0..1]` coordinates, then converts to Printrove's pixel space (4680×5880px) at order time — ensuring print fidelity regardless of screen size.

---

## Edge Case Handling

Real-world integrations fail. This project is built to handle those failures gracefully — no customer payment is ever lost, and every failure is recoverable.

### Decoupled Payment & Fulfillment

Payment (Razorpay) and print fulfillment (Printrove) are **intentionally decoupled**. The system verifies the payment first, persists the order to the database, and *then* attempts fulfillment as a separate step. If the third-party print API fails for any reason, the customer's payment remains safe.

**Why this matters:** Third-party APIs fail — insufficient merchant credits, rate limits, network timeouts, scheduled maintenance. A naive implementation that rolls back payment on fulfillment failure would lose the sale entirely. This architecture ensures zero revenue loss.

### Automatic Error Capture & One-Click Retry

When Printrove fulfillment fails, the system:

1. **Captures the exact error** from Printrove's API response and persists it to the database
2. **Updates order status** to `FULFILLMENT_FAILED` (not a generic error — the customer sees exactly what went wrong)
3. **Surfaces a retry action** directly in the customer's order dashboard

<p align="center">
  <img src="public/screenshots/fulfillment-failed-retry.png" alt="Fulfillment failed state with retry button and detailed error message" width="820" />
</p>

<p align="center"><em>The order card shows the exact Printrove error, reassures the customer their payment is safe, and provides a one-click retry button.</em></p>

### Idempotent Retry Logic

The retry endpoint (`/api/retry-fulfillment`) includes multiple safety guards to prevent duplicate orders:

- **Ownership check** — only the order's owner (matched via Clerk `userId`) can trigger a retry
- **Idempotency guard** — if Printrove already assigned an order ID, the retry is rejected with a `409 Conflict` to prevent duplicate fulfillment
- **State validation** — only orders in `FULFILLMENT_FAILED` status can be retried
- **Design reuse** — if the design was already uploaded to Printrove before the failure, the existing Printrove design ID is reused instead of re-uploading

### Live Order Status Sync

Once an order is successfully placed with Printrove, the system automatically syncs the latest status (Processing → Shipped → Delivered) and tracking numbers from Printrove's API every time the customer visits their orders page — no manual status updates needed.

## Local Development

```bash
git clone https://github.com/karthikgowda7/WearMyIdea.git
cd WearMyIdea
npm install
```

Create `.env.local`:

```env
# Auth
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=

# Database
DATABASE_URL=

# AI
GEMINI_API_KEY=

# Image hosting
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Payments
RAZORPAY_KEY_ID=
NEXT_PUBLIC_RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=

# Fulfillment
PRINTROVE_EMAIL=
PRINTROVE_PASSWORD=
```

```bash
npx prisma migrate dev
npm run dev
```

---

## License

MIT
