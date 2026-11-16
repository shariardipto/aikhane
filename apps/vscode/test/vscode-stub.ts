/**
 * Just enough of the vscode module for tests of code that resolves paths (vitest.config.ts maps "vscode" here).
 * Tests set the open folders with setFolders().
 */
import * as path from "node:path";

export class Uri {
  private constructor(readonly fsPath: string) {}
  readonly scheme = "file";
  static file(p: string) {
    return new Uri(path.normalize(p));
  }
  get path() {
    return this.fsPath.replace(/\\/g, "/");
  }
  toString() {
    return `file://${this.path}`;
  }
}

export interface WorkspaceFolder {
  uri: Uri;
  name: string;
  index: number;
}

const folders: WorkspaceFolder[] = [];

export function setFolders(paths: string[]) {
  folders.splice(0, folders.length, ...paths.map((p, index) => ({ uri: Uri.file(p), name: path.basename(p), index })));
}

export const workspace = {
  get workspaceFolders() {
    return folders.length ? folders : undefined;
  },
};

export const FileType = { File: 1, Directory: 2, SymbolicLink: 64 };
