-- 1. Reconcile prior schema drift idempotently (safe for both fresh DBs and existing db-pushed DBs)
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "email" TEXT,
  ADD COLUMN IF NOT EXISTS "name" TEXT,
  ADD COLUMN IF NOT EXISTS "phone" TEXT,
  ADD COLUMN IF NOT EXISTS "addressLine1" TEXT,
  ADD COLUMN IF NOT EXISTS "city" TEXT,
  ADD COLUMN IF NOT EXISTS "state" TEXT,
  ADD COLUMN IF NOT EXISTS "pincode" TEXT;

ALTER TABLE "Design"
  ADD COLUMN IF NOT EXISTS "cloudinaryPublicId" TEXT,
  ADD COLUMN IF NOT EXISTS "bgRemovalStatus" TEXT;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "userId" TEXT,
  ADD COLUMN IF NOT EXISTS "frontDesignId" TEXT,
  ADD COLUMN IF NOT EXISTS "backDesignId" TEXT,
  ADD COLUMN IF NOT EXISTS "frontDimensions" JSONB,
  ADD COLUMN IF NOT EXISTS "backDimensions" JSONB,
  ADD COLUMN IF NOT EXISTS "printroveDesignId" INTEGER,
  ADD COLUMN IF NOT EXISTS "printroveFrontDesignId" INTEGER,
  ADD COLUMN IF NOT EXISTS "printroveBackDesignId" INTEGER,
  ADD COLUMN IF NOT EXISTS "fulfillmentError" TEXT,
  ADD COLUMN IF NOT EXISTS "color" TEXT,
  ADD COLUMN IF NOT EXISTS "size" TEXT,
  ADD COLUMN IF NOT EXISTS "variantId" INTEGER,
  ADD COLUMN IF NOT EXISTS "printroveStatus" TEXT;

DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "Order_frontDesignId_fkey"
    FOREIGN KEY ("frontDesignId") REFERENCES "Design"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "Order_backDesignId_fkey"
    FOREIGN KEY ("backDesignId") REFERENCES "Design"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Backfill Order.userId from Clerk ID -> User.id (falling back to Design.userId)
UPDATE "Order" o
SET "userId" = u."id"
FROM "User" u
WHERE o."userId" = u."clerkId";

UPDATE "Order" o
SET "userId" = d."userId"
FROM "Design" d
WHERE o."designId" = d."id"
  AND (
    o."userId" IS NULL
    OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = o."userId")
  );

-- 3. Create OrderStatus enum and convert Order.status safely
CREATE TYPE "OrderStatus" AS ENUM (
  'CREATED',
  'PAID',
  'PROCESSING',
  'FULFILLMENT_FAILED',
  'SHIPPED',
  'DELIVERED'
);

ALTER TABLE "Order" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Order"
  ALTER COLUMN "status" TYPE "OrderStatus"
  USING (
    CASE
      WHEN "status" IN ('CREATED', 'PAID', 'PROCESSING', 'FULFILLMENT_FAILED', 'SHIPPED', 'DELIVERED')
        THEN "status"::"OrderStatus"
      ELSE 'PAID'::"OrderStatus"
    END
  );
ALTER TABLE "Order" ALTER COLUMN "status" SET DEFAULT 'CREATED'::"OrderStatus";

-- 4. Enforce Order.userId NOT NULL + FK, nullable razorpayPaymentId, unique constraints, and indexes
ALTER TABLE "Order" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "Order" ALTER COLUMN "razorpayPaymentId" DROP NOT NULL;

CREATE UNIQUE INDEX "Order_razorpayOrderId_key" ON "Order"("razorpayOrderId");
CREATE UNIQUE INDEX "Order_razorpayPaymentId_key" ON "Order"("razorpayPaymentId");

CREATE INDEX "Design_userId_idx" ON "Design"("userId");
CREATE INDEX "Order_userId_idx" ON "Order"("userId");
CREATE INDEX "Order_designId_idx" ON "Order"("designId");

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
