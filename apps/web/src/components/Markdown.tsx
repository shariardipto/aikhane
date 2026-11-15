import { memo, useEffect, useState, type ReactNode } from "react";
import ReactMarkdown, { type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { useI18n } from "../lib/i18n.tsx";
import { hasMath, normalizeMath } from "../lib/math.ts";
import { Icon } from "./pixel.tsx";

type Plugin = NonNullable<Options["rehypePlugins"]>[number];
const highlight: Plugin = [rehypeHighlight, { detect: true, ignoreMissing: true }];

// KaTeX and its styles load the first time a reply has math, so chats without math download nothing extra.
let katex: Plugin | null = null;
let katexLoading: Promise<void> | null = null;
function loadKatex() {
  katexLoading ??= Promise.all([import("rehype-katex"), import("katex/dist/katex.min.css")]).then(([m]) => {
    katex = m.default;
  });
  return katexLoading;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

function CodeBlock({ language, children }: { language: string; children: ReactNode }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard?.writeText(textOf(children).replace(/\n$/, ""));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="my-3 overflow-hidden border border-black/40 bg-[var(--code-bg)] text-[var(--code-ink)]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5">
        <span className="caps text-white/55">{language || "code"}</span>
        <button onClick={copy} className="caps inline-flex items-center gap-1.5 text-white/70 hover:text-white">
          <Icon name={copied ? "check" : "copy"} size={2} /> {copied ? t("copied") : t("copy")}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[0.85rem] leading-relaxed">
        <code className="font-mono">{children}</code>
      </pre>
    </div>
  );
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  // Math written as \( \), \[ \] or $x^2$ becomes $$…$$; prices like "$5" stay text.
  const source = normalizeMath(text);
  const math = hasMath(source);
  const [, setReady] = useState(Boolean(katex));
  useEffect(() => {
    if (math && !katex)
      loadKatex().then(
        () => setReady(true),
        () => {},
      );
  }, [math]);
  const withMath = math && katex !== null;
  return (
    <div className="prose-ak">
      <ReactMarkdown
        remarkPlugins={withMath ? [remarkGfm, [remarkMath, { singleDollarTextMath: false }]] : [remarkGfm]}
        rehypePlugins={withMath ? [katex!, highlight] : [highlight]}
        components={{
          // Fenced code blocks get the dark box with a copy button; inline code stays inline.
          pre: ({ children }) => {
            const child = Array.isArray(children) ? children[0] : children;
            const cls = (child as { props?: { className?: string } } | undefined)?.props?.className ?? "";
            const lang = /language-(\w+)/.exec(cls)?.[1] ?? "";
            return <CodeBlock language={lang}>{(child as { props?: { children?: ReactNode } } | undefined)?.props?.children}</CodeBlock>;
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          // Images in a reply are never loaded by themselves: a reply steered by a pasted or attached
          // document could otherwise send chat text to another server in an image address. They show as
          // a link the reader can choose to open.
          img: ({ src, alt }) =>
            typeof src === "string" && src ? (
              <a href={src} target="_blank" rel="noopener noreferrer nofollow">
                {alt || src}
              </a>
            ) : null,
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
});
