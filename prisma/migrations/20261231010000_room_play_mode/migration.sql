-- Additive only: existing rooms remain NULL; no player or score data changes.
ALTER TABLE "Room" ADD COLUMN "teamMode" BOOLEAN;
