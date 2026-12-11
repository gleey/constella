-- CreateTable
CREATE TABLE "AiExtractionSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "temperature" DOUBLE PRECISION NOT NULL DEFAULT 0.2,
    "maxTokens" INTEGER NOT NULL DEFAULT 8192,
    "promptChars" INTEGER NOT NULL DEFAULT 12000,
    "geminiTimeoutSec" INTEGER NOT NULL DEFAULT 60,
    "requestTimeoutSec" INTEGER NOT NULL DEFAULT 240,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiExtractionSetting_pkey" PRIMARY KEY ("id")
);
