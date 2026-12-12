-- AlterTable
ALTER TABLE "Media" ADD COLUMN "wikiHost" TEXT;
ALTER TABLE "Media" ADD COLUMN "wikiLicense" TEXT;

-- CreateTable
CREATE TABLE "CharacterSourceProvenance" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "externalId" TEXT,
    "url" TEXT,
    "license" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CharacterSourceProvenance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CharacterSourceProvenance_characterId_idx" ON "CharacterSourceProvenance"("characterId");

-- CreateIndex
CREATE INDEX "CharacterSourceProvenance_source_field_idx" ON "CharacterSourceProvenance"("source", "field");

-- AddForeignKey
ALTER TABLE "CharacterSourceProvenance" ADD CONSTRAINT "CharacterSourceProvenance_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;
