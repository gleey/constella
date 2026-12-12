-- One provenance row per (character, source, field): reruns upsert instead of
-- stacking duplicates. Dedupe first (keep earliest row per tuple), then enforce.

DELETE FROM "CharacterSourceProvenance" p
USING "CharacterSourceProvenance" q
WHERE p."characterId" = q."characterId"
  AND p."source" = q."source"
  AND p."field" = q."field"
  AND p.ctid > q.ctid;

CREATE UNIQUE INDEX "CharacterSourceProvenance_characterId_source_field_key"
ON "CharacterSourceProvenance"("characterId", "source", "field");
