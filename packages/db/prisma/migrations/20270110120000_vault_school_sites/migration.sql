-- Additive: the previous release never reads these columns.
ALTER TABLE "vault_credentials" ADD COLUMN "schoolPlatform" TEXT,
ADD COLUMN "schoolUrl" TEXT;
