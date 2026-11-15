import { BRAND } from "@repo/shared";
import { BrandMark } from "./BrandMark.tsx";
import { cx } from "./ui.tsx";

/** The brand mark + serif wordmark. */
export function Logo({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-ink", className)}>
      <BrandMark height={size === "lg" ? 30 : 22} label={BRAND.name} />
      <span className={cx("font-serif leading-none", size === "lg" ? "text-4xl" : "text-[1.6rem]")}>
        Ai<span className="italic">Khane</span>
      </span>
    </span>
  );
}
