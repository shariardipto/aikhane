/**
 * What the agent may touch: resolvePath on real folders. Inside the open folder only; never .git, secret files, or
 * a link that leads out of the project.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePath, WorkspaceError } from "../src/agent/workspace.ts";
import { setFolders } from "./vscode-stub.ts";

let base: string;
let project: string;
let outside: string;

beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "aikhane-paths-"));
  project = path.join(base, "shop");
  outside = path.join(base, "elsewhere");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(project, "src", "app.ts"), "x");
  fs.writeFileSync(path.join(outside, "secret.txt"), "y");
  // A link inside the project to a folder outside it ("junction" works on Windows without admin rights).
  fs.symlinkSync(outside, path.join(project, "linked"), "junction");
  setFolders([project]);
});

afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const refused = (p: string) => {
  try {
    resolvePath(p);
    return "allowed";
  } catch (err) {
    return err instanceof WorkspaceError ? (err.denied ? "denied" : "error") : "crash";
  }
};

describe("the agent's paths", () => {
  it("resolve inside the project, in any spelling", () => {
    expect(resolvePath("src/app.ts").rel).toBe("src/app.ts");
    expect(resolvePath("./src/app.ts").rel).toBe("src/app.ts");
    expect(resolvePath("src\\app.ts").rel).toBe("src/app.ts");
    expect(resolvePath(".").rel).toBe(".");
    expect(resolvePath("src/new/file.ts").rel).toBe("src/new/file.ts"); // not there yet: fine for write
    expect(resolvePath(path.join(project, "src", "app.ts")).rel).toBe("src/app.ts"); // absolute, but inside
  });

  it("never leave it", () => {
    expect(refused("../elsewhere/secret.txt")).toBe("denied");
    expect(refused("src/../../elsewhere/secret.txt")).toBe("denied");
    expect(refused(path.join(outside, "secret.txt"))).toBe("denied");
    expect(refused("linked/secret.txt")).toBe("denied"); // through the link
    expect(refused("linked/new.txt")).toBe("denied");
  });

  it("never touch .git or secret files", () => {
    expect(refused(".git/config")).toBe("denied");
    expect(refused("src/.git/hooks/pre-commit")).toBe("denied");
    expect(refused(".env")).toBe("denied");
    expect(refused("apps/api/.env.local")).toBe("denied");
    expect(refused(".dev.vars")).toBe("denied");
    expect(refused("certs/server.key")).toBe("denied");
    expect(refused("id_rsa")).toBe("denied");
    expect(refused(".env.example")).toBe("allowed");
    expect(refused("src/env.ts")).toBe("allowed");
  });

  it("with several folders open, take the folder from the path's first part", () => {
    const api = path.join(base, "api");
    fs.mkdirSync(api);
    setFolders([project, api]);
    try {
      expect(resolvePath("api/index.ts").rel).toBe("api/index.ts");
      expect(resolvePath("api/index.ts").uri.fsPath).toBe(path.join(api, "index.ts"));
      expect(resolvePath("src/app.ts").rel).toBe("shop/src/app.ts"); // no folder named "src": the first folder
      expect(refused("api/../shop/../elsewhere/x")).toBe("denied");
    } finally {
      setFolders([project]);
    }
  });

  it("say clearly when no folder is open", () => {
    setFolders([]);
    try {
      expect(() => resolvePath("src/app.ts")).toThrow("No folder is open");
    } finally {
      setFolders([project]);
    }
  });
});
