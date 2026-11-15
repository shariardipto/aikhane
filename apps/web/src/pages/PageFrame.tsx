import type { ReactNode } from "react";
import { IconButton, Label } from "../components/ui.tsx";

/** Pages beside the chat (upgrade, settings): a thin top bar with a pixel title, then a scrolling column. */
export function PageFrame({ title, onOpenMenu, children }: { title: string; onOpenMenu: () => void; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3 md:px-6">
        <IconButton icon="menu" label="Menu" onClick={onOpenMenu} className="md:hidden" />
        <Label className="text-ink">{title}</Label>
        <span className="caps ml-auto text-muted">AiKhane</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 py-10 md:px-8">{children}</div>
      </div>
    </div>
  );
}
