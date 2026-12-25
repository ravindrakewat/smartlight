-- Phase 1 MCP (AI assistant) OAuth: additive only. A nullable column on sessions
-- and a new table; no existing row or column is changed or dropped.
-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "oauthGrantId" TEXT;

-- CreateTable
CREATE TABLE "oauth_records" (
    "model" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "grantId" TEXT,
    "userCode" TEXT,
    "uid" TEXT,
    "expiresAt" TIMESTAMPTZ(3),
    "consumedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_records_pkey" PRIMARY KEY ("model","id")
);

-- CreateIndex
CREATE INDEX "oauth_records_grantId_idx" ON "oauth_records"("grantId");

-- CreateIndex
CREATE INDEX "oauth_records_uid_idx" ON "oauth_records"("uid");

-- CreateIndex
CREATE INDEX "oauth_records_userCode_idx" ON "oauth_records"("userCode");

-- CreateIndex
CREATE INDEX "oauth_records_expiresAt_idx" ON "oauth_records"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_oauthGrantId_key" ON "sessions"("oauthGrantId");

