-- A code editor's sign-in (VS Code, Cursor, Windsurf…): it can use only the Code workspace.
ALTER TABLE "session" ADD COLUMN "client" TEXT;
