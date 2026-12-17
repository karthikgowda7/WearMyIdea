CREATE TYPE "GenerationStatus" AS ENUM (
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED'
);

CREATE TABLE "GenerationJob" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "status" "GenerationStatus" NOT NULL DEFAULT 'QUEUED',
  "designId" TEXT,
  "error" TEXT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "provider" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),

  CONSTRAINT "GenerationJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GenerationJob_userId_idx" ON "GenerationJob"("userId");
CREATE INDEX "GenerationJob_status_idx" ON "GenerationJob"("status");

ALTER TABLE "GenerationJob"
  ADD CONSTRAINT "GenerationJob_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "GenerationJob"
  ADD CONSTRAINT "GenerationJob_designId_fkey"
  FOREIGN KEY ("designId") REFERENCES "Design"("id") ON DELETE SET NULL ON UPDATE CASCADE;
