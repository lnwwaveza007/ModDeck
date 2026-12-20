-- Admin-managed external Guest User accounts (MOD-64).

-- CreateEnum
CREATE TYPE "user_account_type" AS ENUM ('sso', 'guest');

-- AlterTable
ALTER TABLE "users"
  ALTER COLUMN "sso_subject" DROP NOT NULL,
  ADD COLUMN "account_type" "user_account_type" NOT NULL DEFAULT 'sso',
  ADD COLUMN "password_hash" TEXT,
  ADD COLUMN "disabled_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE UNIQUE INDEX "users_guest_email_lower_key" ON "users" (LOWER("email")) WHERE "account_type" = 'guest';
