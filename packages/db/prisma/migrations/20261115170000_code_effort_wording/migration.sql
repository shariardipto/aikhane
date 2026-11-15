-- The Code effort's description is shown to users in the effort menu (like Fast's "Quick answers…").
UPDATE "model" SET "description" = 'Models made for programming.', "updatedAt" = now()
WHERE "id" = 'code' AND "description" = 'The Code effort (Code workspace, Max): models for programming.';
