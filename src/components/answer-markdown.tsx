"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { isValidElement, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { normalizeAnswerMarkdown } from "@/lib/answer-markdown";
import { copyText } from "@/lib/clipboard";
import { ArtifactLinkContext, ArtifactPreviewContext, artifactStorageIdentity } from "@/components/artifact-link-context";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
};

const COLLAPSED_CODE_LINES = 5;
const COLLAPSED_RESULT_LINES = 10;
const COLLAPSED_ERROR_LINES = 2;

const OUTPUT_LANGUAGES = new Set(["text", "txt", "plaintext", "output", "stdout", "stderr", "console", "log", "result"]);

type CodeVariant = "code" | "error" | "result" | "text";

type CodeProps = { className?: string; "data-language"?: string; children?: ReactNode };

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

function isPythonError(source: string) {
  const value = source.trimStart();
  if (/^Error\s*:/i.test(value) || /Traceback\s*\(most recent call last\)/i.test(value)) return true;
  const hasTraceback = /\bTraceback\b/i.test(value);
  const hasJupyterFrame = /Cell In\[\d+\], line \d+/i.test(value);
  const hasException = /\b(?:TimeoutError|AttributeError|ValueError|TypeError|NameError|RuntimeError|ImportError|ModuleNotFoundError|IndexError|KeyError|ZeroDivisionError|AssertionError|MemoryError|NotImplementedError|FileNotFoundError|PermissionError|OSError|Exception)\s*:/i.test(value);
  return hasException && (hasTraceback || hasJupyterFrame);
}

function codeVariant(language: string | undefined, source: string): CodeVariant {
  const lang = (language ?? "").trim().toLowerCase();
  if (lang === "error") return "error";
  if (OUTPUT_LANGUAGES.has(lang)) return "result";
  if (isPythonError(source)) return "error";
  return "code";
}

const FILE_LINK_EXTENSIONS = new Set([
  "stl", "step", "stp", "glb", "gltf", "obj", "3mf", "pdf", "zip", "npz",
  "csv", "tsv", "json", "jsonl", "txt", "md", "markdown", "log", "cif",
  "docx", "xlsx", "ipynb", "png", "jpg", "jpeg", "gif", "webp", "avif",
]);

function downloadLinkName(href: string | undefined, children: ReactNode): string {
  if (!href) return "";
  let url: URL;
  try { url = new URL(href, "http://local.invalid"); } catch { return ""; }
  let filename = "";
  try { filename = decodeURIComponent(url.pathname.split("/").pop() || ""); } catch { filename = url.pathname.split("/").pop() || ""; }
  const extension = filename.includes(".") ? filename.split(".").pop()?.toLowerCase() || "" : "";
  const internal = /^\/api\/evaluation\//.test(url.pathname) || url.pathname.includes("/minio/") || /\/artifacts\/\d+$/.test(url.pathname);
  if (!internal && !FILE_LINK_EXTENSIONS.has(extension)) return "";
  const label = textOf(children).trim().replace(/^下载\s*/, "");
  return label && !/^https?:\/\//i.test(label) ? label : filename || "文件";
}

function DownloadGlyph() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v10" /><path d="m8 10 4 4 4-4" /><path d="M5 19h14" /></svg>;
}


function InlineHtmlArtifact({ src, href, label, fullscreen }: { src: string; href?: string; label: string; fullscreen?: () => void }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(src, { cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw Error(); return response.text(); })
      .then(value => { if (!controller.signal.aborted) setHtml(value); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [src]);
  if (failed) return <a className="run-file-link" href={href || src} target="_blank" rel="noreferrer noopener"><DownloadGlyph /><span>{label}</span></a>;
  return <span className="run-inline-html">
    <span className="run-inline-html-head"><span className="run-inline-html-name">{label}</span>{fullscreen && <button type="button" onClick={fullscreen}>全屏</button>}<a href={href || src} download={label}>下载</a></span>
    {html === null ? <span className="run-inline-html-loading" role="status">正在加载网页…</span> : <iframe title={`${label} 预览`} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} />}
  </span>;
}

function FileDownloadLink({ href, previewSrc, children, className, ...props }: ComponentProps<"a"> & { previewSrc?: string }) {
  const preview = useContext(ArtifactPreviewContext);
  if (previewSrc && /\.html?$/i.test(String(children))) return <InlineHtmlArtifact src={previewSrc} href={href} label={String(children)} fullscreen={preview ? () => preview(previewSrc) : undefined} />;
  return <a {...props} href={href} className={["run-file-link", className].filter(Boolean).join(" ")} target="_blank" rel="noreferrer noopener"><DownloadGlyph /><span>{children}</span></a>;
}

function CodeBlock({ code, language, children, streaming = false, generating = false, variant: forced }: {
  code: string;
  language?: string;
  children?: ReactNode;
  streaming?: boolean;
  generating?: boolean;
  variant?: CodeVariant;
}) {
  const variant = forced ?? codeVariant(language, code);
  const source = code.replace(/\n$/, "");
  const lineCount = source.trimEnd().split("\n").length;
  const collapseLines = variant === "error" ? COLLAPSED_ERROR_LINES : variant === "result" || variant === "text" ? COLLAPSED_RESULT_LINES : COLLAPSED_CODE_LINES;
  const canCollapse = lineCount > collapseLines;
  const [expanded, setExpanded] = useState(false);
  const showMessage = useActionMessage();
  const preRef = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const node = preRef.current;
    if (!streaming || !node) return;
    const onScroll = () => {
      stick.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 8;
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, [streaming]);
  useLayoutEffect(() => {
    const node = preRef.current;
    if (streaming && node && !expanded && stick.current) node.scrollTop = node.scrollHeight;
  }, [streaming, expanded, code]);
  async function copy() {
    try {
      await copyText(source);
      showMessage("success", "代码已复制", "copy-code");
    } catch { showMessage("error", "复制失败，请手动选择代码", "copy-code"); }
  }
  const label = variant === "result" ? "运行结果" : variant === "error" ? "错误" : variant === "text" ? "文本" : language ? language.toUpperCase() : "代码";
  return <div className="code-block" data-variant={variant} data-collapsible={canCollapse} data-expanded={expanded} data-streaming={generating || undefined}>
    <div className="code-block-head">
      <div className="code-block-label">
        <span className="code-block-lang">{label}</span>
        {variant === "code" && <span className="code-block-status">{generating ? "代码生成中" : "代码已完成"}</span>}
      </div>
      <div className="code-block-actions">
        <button type="button" className="code-block-action" aria-label="复制代码" onClick={() => void copy()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5h10" /></svg>
          <span className="code-block-copy-label">复制</span>
        </button>
        {canCollapse && <button type="button" className="code-block-action code-block-toggle" aria-expanded={expanded} aria-label={expanded ? "收起代码" : "展开代码"} onClick={() => setExpanded((value) => !value)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></button>}
      </div>
    </div>
    <pre ref={preRef} className="code-block-pre"><code className={language ? `language-${language}` : undefined} data-language={language}>{children ?? source}</code></pre>
  </div>;
}

const oneLineDisplayMath = /^\s*\$\$(.+)\$\$\s*$/;

const codeFenceLine = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/;

function closesFence(line: RegExpExecArray | null, delimiter: string) {
  return line !== null && line[1].startsWith(delimiter) && !line[2].trim();
}

function promoteSingleLineDisplayMath(content: string) {
  const lines = content.split("\n");
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const match = codeFenceLine.exec(line.trimStart());
    if (fence) {
      if (closesFence(match, fence)) fence = null;
      continue;
    }
    if (match) { fence = match[1]; continue; }
    const math = oneLineDisplayMath.exec(line);
    if (!math) continue;
    const formula = math[1].trim();
    if (!formula) continue;
    lines.splice(index, 1, "$$", formula, "$$");
    index += 2;
  }
  return lines.join("\n");
}

function remarkCjkBoldFallback() {
  return (tree: MdNode, file: { value?: unknown }) => {
    const source = String(file.value ?? "");
    const visit = (parent: MdNode) => {
      if (["link", "linkReference", "strong", "emphasis"].includes(parent.type)) return;
      const children: MdNode[] = [];
      for (const node of parent.children ?? []) {
        if (node.children) visit(node);
        if (node.type !== "text" || typeof node.value !== "string") { children.push(node); continue; }
        const value = node.value;
        const start = node.position?.start?.offset;
        const end = node.position?.end?.offset;
        if (typeof start !== "number" || typeof end !== "number" || source.slice(start, end) !== value || value.includes("$")) { children.push(node); continue; }
        const matches = [...value.matchAll(/\*\*([^*\n]+?)\*\*/g)];
        let cursor = 0;
        for (const match of matches) {
          const inner = match[1];
          const label = inner.trim();
          if (!/[\u3400-\u9fff]/u.test(label)) continue;
          const index = match.index;
          const leading = inner.slice(0, inner.indexOf(label));
          const trailing = inner.slice(inner.indexOf(label) + label.length);
          const before = value.slice(cursor, index) + leading;
          if (before) children.push({ type: "text", value: before });
          children.push({ type: "strong", children: [{ type: "text", value: label }] });
          if (trailing) children.push({ type: "text", value: trailing });
          cursor = index + match[0].length;
        }
        if (cursor === 0) children.push(node);
        else if (cursor < value.length) children.push({ type: "text", value: value.slice(cursor) });
      }
      parent.children = children;
    };
    visit(tree);
  };
}

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "div", "figure", "figcaption", "img", "table", "thead", "tbody", "tr", "th", "td", "mark"],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), "target", "rel"],
    code: [["className", /^language-./, "math-inline", "math-display"]],
    span: [...(defaultSchema.attributes?.span ?? []), ["className", "math-inline", "math-display"]],
    div: [...(defaultSchema.attributes?.div ?? []), "className"],
    figure: [...(defaultSchema.attributes?.figure ?? []), "className"],
    figcaption: [...(defaultSchema.attributes?.figcaption ?? []), "className"],
    img: [...(defaultSchema.attributes?.img ?? []), "src", "alt", "title", "width", "height", "loading"],
    table: [...(defaultSchema.attributes?.table ?? []), "className"],
    td: [...(defaultSchema.attributes?.td ?? []), "align"],
    th: [...(defaultSchema.attributes?.th ?? []), "align"],
  },
  protocols: { ...defaultSchema.protocols, href: ["http", "https"], src: ["http", "https", "data"] },
};

const REMARK_FULL = (breaks: boolean) => [remarkGfm, remarkMath, ...(breaks ? [remarkBreaks] : []), remarkCjkBoldFallback];
const REHYPE_FULL = [rehypeRaw, [rehypeSanitize, sanitizeSchema], [rehypeHighlight, { detect: false, ignoreMissing: true }], [rehypeKatex, { trust: false, strict: "ignore", throwOnError: false, errorColor: "inherit" }]] as NonNullable<React.ComponentProps<typeof Markdown>["rehypePlugins"]>;
const REHYPE_LIGHT = [rehypeRaw, [rehypeSanitize, sanitizeSchema]] as NonNullable<React.ComponentProps<typeof Markdown>["rehypePlugins"]>;

function transformUrl(url: string, key: string) {
  if (key === "src" && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(url)) return url;
  return defaultUrlTransform(url);
}

type Fence = { start: number; delimiter: string; language: string; body: string };

function findOpenFence(content: string): Fence | null {
  if (!content.includes("```") && !content.includes("~~~")) return null;
  const lines = content.split("\n");
  let offset = 0;
  let open: Omit<Fence, "body"> | null = null;
  for (const line of lines) {
    const match = codeFenceLine.exec(line);
    if (open) {
      if (closesFence(match, open.delimiter)) open = null;
    } else if (match) {
      open = { start: offset, delimiter: match[1], language: match[2].trim().split(/\s+/)[0] ?? "" };
    }
    offset += line.length + 1;
  }
  if (!open) return null;
  const firstLine = /^[^\n]*\n?/.exec(content.slice(open.start))?.[0] ?? "";
  return { ...open, body: content.slice(open.start + firstLine.length) };
}

function MarkdownLink({ children, href, ...props }: ComponentProps<"a"> & { node?: unknown }) {
  delete props.node;
  const artifacts = useContext(ArtifactLinkContext);
  const artifact = artifacts?.get(artifactStorageIdentity(href));
  const downloadName = downloadLinkName(href, children);
  if (downloadName) return <FileDownloadLink {...props} href={artifact || href} previewSrc={artifact} title={`下载 ${downloadName}`}>{downloadName}</FileDownloadLink>;
  return <a {...props} href={artifact || href} target="_blank" rel="noreferrer noopener">{children}</a>;
}

function RegisteredImage({ src, alt, title, width, height }: Pick<ComponentProps<"img">, "alt" | "title" | "width" | "height"> & { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span role="status">{alt ? `${alt} · ` : ""}图片暂无法读取。 <a href={src} target="_blank" rel="noreferrer noopener">查看文件</a></span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt ?? ""} title={title} width={width} height={height} loading="lazy" onError={() => setFailed(true)} />;
}

function MarkdownImage({ src, alt, title, width, height }: ComponentProps<"img">) {
  const artifacts = useContext(ArtifactLinkContext);
  if (typeof src !== "string" || !src) return null;
  const artifact = artifacts?.get(artifactStorageIdentity(src));
  if (artifact) return <RegisteredImage key={artifact} src={artifact} alt={alt} title={title} width={width} height={height} />;
  if (!/^https?:\/\//i.test(src) && !/^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(src)) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt ?? ""} title={title} width={width} height={height} loading="lazy" />;
}

function makePre(flags: { streaming?: boolean; generating?: boolean } = {}) {
  return function PreBlock({ children }: ComponentProps<"pre">) {
    const child = Array.isArray(children) ? children[0] : children;
    const props = isValidElement<CodeProps>(child) ? child.props : null;
    const source = textOf(props?.children).replace(/\n$/, "");
    const language = props?.["data-language"] ?? /language-([\w+.-]+)/.exec(props?.className ?? "")?.[1];
    return <CodeBlock code={source} language={language} streaming={flags.streaming} generating={flags.generating}>{props?.children}</CodeBlock>;
  };
}

const components: NonNullable<React.ComponentProps<typeof Markdown>["components"]> = {
  a: MarkdownLink,
  img: MarkdownImage,
  table: ({ children }) => <div className="run-table-wrap"><table>{children}</table></div>,
  code: ({ className, children }) => {
    const language = /language-([\w+.-]+)/.exec(className ?? "")?.[1];
    return <code className={className} data-language={language}>{children}</code>;
  },
  pre: makePre(),
};

const streamingComponents: typeof components = {
  ...components,
  pre: makePre({ streaming: true, generating: true }),
};

const sharedComponents: typeof components = {
  ...components,
  a: SharedMarkdownLink,
  img: SharedMarkdownImage,
};

const sharedStreamingComponents: typeof sharedComponents = {
  ...sharedComponents,
  pre: makePre({ streaming: true, generating: true }),
};

function SharedMarkdownLink({ children, href }: ComponentProps<"a">) {
  const artifacts = useContext(ArtifactLinkContext);
  const path = href && artifacts?.get(href);
  if (!path) return <>{children}</>;
  const downloadName = downloadLinkName(href, children);
  if (downloadName) return <FileDownloadLink href={path} previewSrc={path} title={`下载 ${downloadName}`}>{downloadName}</FileDownloadLink>;
  return <a href={path} target="_blank" rel="noreferrer noopener">{children}</a>;
}

function SharedMarkdownImage({ src, alt, title, width, height }: ComponentProps<"img">) {
  const artifacts = useContext(ArtifactLinkContext);
  const path = typeof src === "string" && artifacts?.get(src);
  if (path) return <RegisteredImage key={path} src={path} alt={alt} title={title} width={width} height={height} />;
  return alt ? <span>{alt}</span> : null;
}

export const AnswerMarkdown = memo(function AnswerMarkdown({ content, streaming = false, breaks = false, empty = "暂无回答。", readOnlyShare = false }: { content: string; streaming?: boolean; breaks?: boolean; empty?: string; readOnlyShare?: boolean }) {
  const display = useMemo(() => promoteSingleLineDisplayMath(normalizeAnswerMarkdown(content, { streaming })), [content, streaming]);
  const openFence = useMemo(() => streaming ? findOpenFence(display) : null, [display, streaming]);
  const renderers = readOnlyShare ? sharedComponents : components;
  if (openFence) {
    const prefix = display.slice(0, openFence.start);
    // 补一个闭合围栏让未完成的代码块也走完整高亮管线。
    const partial = `${display.slice(openFence.start)}\n${openFence.delimiter}\n`;
    return <>
      {prefix.trim() && <Markdown remarkPlugins={REMARK_FULL(breaks)} rehypePlugins={REHYPE_LIGHT} urlTransform={transformUrl} components={renderers}>{prefix}</Markdown>}
      <Markdown remarkPlugins={REMARK_FULL(breaks)} rehypePlugins={REHYPE_FULL} urlTransform={transformUrl} components={readOnlyShare ? sharedStreamingComponents : streamingComponents}>{partial}</Markdown>
    </>;
  }
  return <Markdown remarkPlugins={REMARK_FULL(breaks)} rehypePlugins={REHYPE_FULL} urlTransform={transformUrl} components={renderers}>{display.trim() ? display : empty}</Markdown>;
});
