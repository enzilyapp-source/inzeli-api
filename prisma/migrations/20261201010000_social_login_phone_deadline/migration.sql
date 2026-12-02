-- Existing accounts stay exempt: the deadline is nullable, with no backfill.
BEGIN;
ALTER TABLE "User" ADD COLUMN "phoneVerificationDueAt" TIMESTAMP(3);
CREATE TABLE "SocialIdentity" (
 "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "provider" TEXT NOT NULL, "subject" TEXT NOT NULL,
 "clientId" TEXT NOT NULL, "refreshTokenEncrypted" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "SocialIdentity_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "SocialIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SocialIdentity_provider_subject_key" ON "SocialIdentity"("provider", "subject");
CREATE UNIQUE INDEX "SocialIdentity_userId_provider_key" ON "SocialIdentity"("userId", "provider");
CREATE INDEX "User_phoneVerificationDueAt_idx" ON "User"("phoneVerificationDueAt");
COMMIT;
