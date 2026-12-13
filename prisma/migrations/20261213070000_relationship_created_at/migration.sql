-- Integrity plan 2.3: timestamp relations so future batch writes are rollback-able.
ALTER TABLE "Relationship" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
