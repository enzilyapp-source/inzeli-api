-- Additive support-only tables. No existing account/OTP data is changed.
CREATE TABLE "SupportConversation" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "pending" BOOLEAN NOT NULL DEFAULT true,
  "messageCount" INTEGER NOT NULL DEFAULT 1,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupportConversation_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SupportMessage" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "replyToMessageId" TEXT,
  "aiClaimedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SupportConversation_pending_updatedAt_idx" ON "SupportConversation"("pending", "updatedAt");
CREATE INDEX "SupportConversation_expiresAt_idx" ON "SupportConversation"("expiresAt");
CREATE INDEX "SupportMessage_conversationId_createdAt_idx" ON "SupportMessage"("conversationId", "createdAt");
CREATE UNIQUE INDEX "SupportMessage_replyToMessageId_key" ON "SupportMessage"("replyToMessageId");
CREATE TABLE "SupportAiUsage" (
  "day" TEXT NOT NULL PRIMARY KEY,
  "calls" INTEGER NOT NULL DEFAULT 0
);
