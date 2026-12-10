import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";

const h = React.createElement;
const here = path.dirname(new URL(import.meta.url).pathname);
const read = (file) => fs.readFileSync(file, "utf8");
const data = JSON.parse(read(path.join(here, "data.json")));
const answer = data.answer;
const question = data.question;
const recs = data.recommendations;
const styles = read(path.join(here, "styles.css"));

const TEAM1 = data.team1;
const TEAM2 = data.team2;
let finalMd = data.final;

const esc = (value) => String(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
const stripThink = (value) => value.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/i, "").trim();

const FILE_EXT = /\.(?:py|csv|tsv|json|jsonl|md|txt|zip|log|png|jpe?g|webp|gif|pdf|stl|step|stp|glb|gltf|obj|3mf|npz|docx|xlsx|ipynb)$/i;

function minioName(href) {
  if (!href) return "";
  try {
    const url = new URL(href);
    if (!/minio/.test(url.hostname + url.pathname)) return "";
    return decodeURIComponent(url.pathname.split("/").pop() || "");
  } catch {
    return "";
  }
}

function fileIcon() {
  return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
    h("path", { d: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" }),
    h("path", { d: "M14 3v5h5" }));
}

function chevron() {
  return h("svg", { className: "chevron", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d: "m6 9 6 6 6-6" }));
}

const squareChevron = (live = false) => `<span class="row-chevron${live ? " is-live" : ""}" aria-hidden="true">${live ? '<span class="live-dot"></span>' : renderToStaticMarkup(chevron())}</span>`;
const TOOL_CHECK = '<span class="tool-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg></span>';



function MarkdownLink({ href, children }) {
  const name = minioName(href);
  if (name && FILE_EXT.test(name)) {
    return h("span", { className: "file-chip md-file-chip", title: "原型中不下载文件" }, fileIcon(), h("span", { className: "file-name" }, name));
  }
  return h("a", { className: "md-link", href, target: "_blank", rel: "noreferrer noopener" }, children);
}

function MarkdownImage({ src, alt }) {
  const local = /equal_stiffness_thermal\.png/i.test(src || "") ? "assets/equal_stiffness_thermal.png" : src;
  return h("img", { className: "md-img", src: local, alt: alt || "", loading: "lazy" });
}

function MarkdownTable({ children }) {
  return h("div", { className: "table-wrap" }, h("table", null, children));
}

function MarkdownPre({ children }) {
  const child = React.Children.toArray(children)[0];
  const props = React.isValidElement(child) ? child.props : {};
  const className = props.className || "";
  const language = /language-([\w+.-]+)/.exec(className)?.[1] || "";
  return h("div", { className: "code-block" },
    h("div", { className: "code-head" }, h("span", null, language ? language.toUpperCase() : "代码"), h("button", { className: "code-copy", type: "button" }, "复制")),
    h("pre", { className: "code-pre" }, h("code", { className }, props.children ?? null)));
}

const components = { a: MarkdownLink, img: MarkdownImage, table: MarkdownTable, pre: MarkdownPre };
const renderMd = (markdown) => renderToStaticMarkup(h(Markdown, {
  remarkPlugins: [remarkGfm, remarkMath],
  rehypePlugins: [[rehypeHighlight, { detect: false, ignoreMissing: true }], [rehypeKatex, { throwOnError: false, strict: "ignore" }]],
  components,
}, markdown));

const decorateCites = (html) => html.replace(/\[(\d+)\]/g, '<sup class="cite" data-ref="$1" title="查看参考来源 $1">$1</sup>');

function figureHtml(html) {
  return html.replace(/<p>\s*(<img[^>]*class="md-img"[^>]*>)\s*<\/p>/g, (_, img) => `<figure class="md-figure">${img}<figcaption>图 1 · 等刚度厚度与热应力对比（代码工程师生成）</figcaption></figure>`);
}

/* ---------- 1. 最终总结：按 H2 拆成可读的分节 ---------- */
finalMd = stripThink(finalMd);
finalMd = finalMd.replace(/\n!\[[^\]]*\]\([^)]*\)\s*$/, "").trim();
const chunks = finalMd.split(/\n(?=##\s+)/);
const lead = chunks.shift().trim();
const sections = chunks.map((chunk) => {
  const newline = chunk.indexOf("\n");
  return {
    title: chunk.slice(0, newline).replace(/^##\s+/, "").trim(),
    body: chunk.slice(newline + 1).trim(),
  };
});

function sectionHtml(section) {
  const body = figureHtml(decorateCites(renderMd(section.body)));
  if (section.title === "还缺什么") {
    return `<section class="answer-section" data-tone="warning"><h2>${esc(section.title)}</h2>${body}</section>`;
  }
  if (section.title === "公式附录" || section.title === "参考来源") {
    let inner = body;
    let items = (inner.match(/<li>/g) || []).length;
    if (section.title === "参考来源") {
      let index = 0;
      inner = inner.replace(/<li>/g, () => `<li id="ref-${++index}">`);
    }
    return `<details class="appendix"${section.title === "参考来源" ? ' data-refs="true"' : ""}><summary>${renderToStaticMarkup(chevron())}<strong>${esc(section.title)}</strong><span class="count">${items} 条</span></summary><div class="md">${inner}</div></details>`;
  }
  return `<section class="answer-section"><h2>${esc(section.title)}</h2>${body}</section>`;
}

/* ---------- 2. 过程：步骤分组、团队输出 ---------- */
const steps = data.steps;

function groupSteps(list) {
  const groups = [];
  for (const step of list) {
    const last = groups.at(-1);
    if (last && last.title === step.title) last.items.push(step);
    else groups.push({ title: step.title, items: [step] });
  }
  return groups;
}

const displayTitle = (title) => title.replace(/^正在/, "");
function stepsHtml(list) {
  const groups = groupSteps(list);
  return `<div class="steps">${groups.map((group) => {
    const title = displayTitle(group.title);
    if (group.items.length > 1) {
      return `<details class="step-group"><summary><span class="step-title">${esc(title)}</span><span class="step-count">×${group.items.length}</span>${renderToStaticMarkup(chevron())}</summary><ul>${group.items.map((step) => `<li>${esc(step.detail || step.title)}</li>`).join("")}</ul></details>`;
    }
    const step = group.items[0];
    const detail = step.detail.trim();
    const show = detail && detail !== step.title;
    const isFile = /(?:\.md|\.csv|\.py|\.png)$/i.test(detail);
    return `<div class="step-row"><span class="step-main"><span class="step-title">${esc(title)}</span>${show ? `<span class="step-detail${isFile ? " is-file" : ""}" title="${esc(detail)}">${esc(detail)}</span>` : ""}</span></div>`;
  }).join("")}</div>`;
}

function teamHtml({ index, name, elapsed, content, live }) {
  const body = figureHtml(renderMd(stripThink(content)));
  const status = live
    ? `<span class="only-live"><span class="live-dot"></span>生成中 · 已 12 秒</span><span class="only-final">已结束 · ${elapsed} 秒</span>`
    : `已结束 · ${elapsed} 秒`;
  return `<details class="team" data-live="${live ? "true" : "false"}">
    <summary><span class="team-name">团队输出 · ${esc(name)}</span><span class="team-meta">第 ${index} 段</span><span class="team-status">${status}</span>${renderToStaticMarkup(chevron())}</summary>
    <div class="team-body md">${body}</div>
    ${live ? '<div class="team-live-note only-live"><span class="live-dot"></span>正在继续生成…</div>' : ""}
  </details>`;
}

const teamName = (data.teams[0]?.name || "代码工程师").replace(/\(/g, "（").replace(/）$/, "）");
const team1 = { index: 1, name: teamName, elapsed: Math.round(data.teams[0]?.elapsed ?? 74), content: TEAM1, live: false };
const team2 = { index: 2, name: teamName, elapsed: Math.round(data.teams[1]?.elapsed ?? 54), content: TEAM2, live: true };

const narr = [
  answer.slice(0, 52),
  answer.slice(52, 132),
  answer.slice(132, 332),
  answer.slice(332, 567),
  answer.slice(567, 657),
].map((part) => decorateCites(renderMd(part.trim())));

const stepsA = steps.filter((step) => step.offset === 52);
const stepsB = steps.filter((step) => step.offset === 132);
const stepsC = steps.filter((step) => step.offset === 657);
const toolGroupCount = [stepsA, stepsB, stepsC].filter((group) => group.length > 0).length;
const liveGroupCount = [stepsA, stepsB].filter((group) => group.length > 0).length;

function toolEntryHtml(step) {
  const title = displayTitle(step.title);
  const raw = step.detail.trim();
  let label = title;
  let detail = raw;
  let file = "";
  let status = "";
  let mono = false;
  if (title === "写入") { label = "编辑文件"; file = raw.split("/").pop() || raw; detail = ""; }
  else if (title === "获取文件") { label = "获取文件"; detail = ""; }
  else if (title === "查看图片") { label = "查看图片"; detail = raw; }
  else if (title === "复制文件、查看目录") { label = "终端命令"; status = "已运行"; detail = raw; mono = true; }
  else if (title === "进入总结") { label = "已思考"; detail = "进入总结"; }
  else if (title === "读取技能") { label = "读取技能"; detail = raw.replace(/^技能\s*/, ""); }
  else if (title === "查询可调度的团队") { label = "查询团队"; detail = raw; }
  else if (title === "搜索工具") { label = "搜索工具"; detail = ""; }
  else if (title === "搜索网页") { label = "搜索网页"; detail = raw; }
  const showDetail = Boolean(detail) && detail !== label;
  return `<div class="tool-entry">${TOOL_CHECK}<span class="tool-label">${esc(label)}</span>${status ? `<span class="tool-status">${esc(status)}</span>` : ""}${file ? `<span class="tool-file" title="${esc(file)}">${esc(file)}</span>` : ""}${showDetail ? `<span class="tool-detail${mono ? " is-mono" : ""}" title="${esc(detail)}">${esc(detail)}</span>` : ""}</div>`;
}

const toolRow = (list) => `<details class="tool-group">
  <summary class="tool-summary">${squareChevron()}<span class="tool-title">执行工具</span><span class="tool-count">${list.length} 次</span></summary>
  <div class="tool-body">${list.map(toolEntryHtml).join("")}</div>
</details>`;

const processBody = `
  <div class="narration md">${narr[0]}</div>
  ${toolRow(stepsA)}
  <div class="narration md">${narr[1]}</div>
  ${toolRow(stepsB)}
  <div class="narration md">${narr[2]}</div>
  ${teamHtml(team1)}
  <div class="narration md">${narr[3]}</div>
  ${teamHtml(team2)}
  <div class="only-final">
    <div class="narration md">${narr[4]}</div>
    ${toolRow(stepsC)}
  </div>`;

/* ---------- 3. 文件与追问 ---------- */
const artifacts = data.artifacts;
const fileChips = artifacts.map((artifact) => {
  const size = typeof artifact.size === "number" && artifact.size > 0 ? `${Math.max(1, Math.round(artifact.size / 1024))} KB` : "";
  return `<span class="file-chip" title="原型中不下载文件">${renderToStaticMarkup(fileIcon())}<span class="file-name">${esc(artifact.name)}</span>${size ? `<span class="file-size">${size}</span>` : ""}</span>`;
}).join("");

const recItems = recs.map((item, index) => `<button type="button" class="rec-item" data-rec="${index}"><span class="rec-index">${String(index + 1).padStart(2, "0")}</span><span>${esc(item.text || item.question || "")}</span><span class="rec-arrow"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></span></button>`).join("");

/* ---------- 4. 组装 HTML ---------- */
const katexCss = read(path.join(here, "../../node_modules/katex/dist/katex.min.css"))
  .replace(/url\(fonts\//g, "url(https://cdn.jsdelivr.net/npm/katex@0.16.47/dist/fonts/");

const html = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>对话输出样式 · 简洁版 · 户外储能机柜选材</title>
<style>${katexCss}</style>
<style>${styles}</style>
</head>
<body data-state="final">
  <header class="demo-bar">
    <div class="demo-bar-inner">
      <div class="demo-title">
        <strong>对话输出样式 · 简洁版</strong>
        <span>ALPHA 产品 · 科学材料 · 2026-12-09 10:36 · 运行 a1031cd7</span>
      </div>
      <div class="demo-controls">
        <div class="seg" role="group" aria-label="主题">
          <button type="button" data-theme-btn="light" aria-pressed="true">浅色</button>
          <button type="button" data-theme-btn="dark" aria-pressed="false">深色</button>
        </div>
        <div class="seg" role="group" aria-label="对话状态">
          <button type="button" data-state-btn="final" aria-pressed="true">已完成</button>
          <button type="button" data-state-btn="live" aria-pressed="false">过程中</button>
        </div>
      </div>
    </div>
  </header>

  <main class="page">
    <article class="sheet">
      <div class="run-eyebrow">
        <span class="dot" aria-hidden="true"></span>
        <span>ALPHA 产品 · 科学材料</span>
        <span class="sep">·</span>
        <span>2026-12-09 10:36</span>
        <span class="run-state only-final">已完成 · 6 分 35 秒</span>
        <span class="run-state only-live" data-live="true"><span class="live-dot" aria-hidden="true"></span>运行中 · 3 分 52 秒</span>
      </div>

      <div class="question-card">
        <p>${esc(question)}</p>
      </div>

      <button type="button" class="process-summary only-final" id="process-toggle" aria-expanded="false" aria-controls="process-body">
        ${renderToStaticMarkup(chevron())}
        <span class="summary-text"><strong>已处理</strong><span class="summary-meta"> 6 分 35 秒 · ${toolGroupCount} 组工具 · 2 段团队输出</span></span>
      </button>

      <div class="process-live-head only-live">
        <span class="live-dot" aria-hidden="true"></span>
        <strong>正在处理</strong>
        <span class="summary-meta"> 3 分 52 秒 · ${liveGroupCount} 组工具</span>
      </div>

      <div class="process-body" id="process-body" hidden>
        ${processBody}
      </div>

      <div class="pending only-live">
        <span class="live-dot" aria-hidden="true"></span>
        <span>正在生成最终总结</span>
        <span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      </div>

      <div class="final-head only-final">
        <span class="final-label">最终总结</span>
        <span class="final-actions">
          <button type="button" class="ghost-btn" id="copy-all"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/></svg>复制</button>
        </span>
      </div>

      <div class="answer-body only-final">
        <div class="lead">${decorateCites(renderMd(lead))}</div>
        ${sections.map(sectionHtml).join("")}
      </div>

      <div class="files only-final">
        <div class="files-head">生成文件 <span class="count">${artifacts.length}</span></div>
        <div class="file-chips">${fileChips}</div>
      </div>

      <div class="recs only-final">
        <div class="recs-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 16l-1.7-5L6 9.3l4.3-1.7L12 3Z"/><path d="M19 15l.7 1.9L21.6 18l-1.9.7L19 20.6l-.7-1.9L16.4 18l1.9-1.1L19 15Z"/></svg><span>接下来可以继续问</span></div>
        <div class="rec-list">${recItems}</div>
      </div>

      <div class="answer-foot only-final">
        <span>已完成</span><span class="sep">·</span><span>总耗时 6 分 35 秒</span><span class="sep">·</span><span>25 步</span><span class="sep">·</span><span>2 段团队输出</span>
      </div>
    </article>
  </main>

  <div class="notes">
    <strong>本原型只改展示，不改内容：</strong>
    <ul>
      <li>工具保持原位：旁白后是该段的「执行工具 16 次」，下一段旁白后是「3 次」，最后「6 次」；不合并、不挪到顶部。</li>
      <li>每组工具展开是这一段的完整逐条清单；标签用动作名：读取技能、编辑文件、终端命令、已思考。</li>
      <li>旁白和团队输出仍在原位置；已结束的团队输出自动折成一行。</li>
      <li>正文不套框；只有入口小方块、文件卡、代码块和表格保留必要的浅底。</li>
      <li>数据来自真实运行 a1031cd7；最终总结、团队输出与步骤均为原始内容，未改写。</li>
      <li>也可直接用地址后缀打开对应状态：<code>#light-final</code>、<code>#dark-final</code>、<code>#light-live</code>、<code>#dark-live</code>。</li>
    </ul>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

<script>
(() => {
  const root = document.documentElement;
  const body = document.body;
  const processBody = document.getElementById("process-body");
  const processToggle = document.getElementById("process-toggle");
  const toast = document.getElementById("toast");
  let toastTimer;

  const showToast = (text) => {
    toast.textContent = text;
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 1800);
  };

  const applyTheme = (theme) => {
    root.dataset.theme = theme;
    document.querySelectorAll("[data-theme-btn]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.themeBtn === theme)));
  };

  document.querySelectorAll("[data-theme-btn]").forEach((button) => {
    button.addEventListener("click", () => applyTheme(button.dataset.themeBtn));
  });

  const applyState = (state) => {
    body.dataset.state = state;
    document.querySelectorAll("[data-state-btn]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.stateBtn === state)));
    if (!processBody || !processToggle) return;
    const live = state === "live";
    processBody.hidden = !live;
    processToggle.setAttribute("aria-expanded", String(live));
    document.querySelectorAll("details.team").forEach((team) => {
      team.open = live && team.dataset.live === "true";
    });
  };

  document.querySelectorAll("[data-state-btn]").forEach((button) => {
    button.addEventListener("click", () => applyState(button.dataset.stateBtn));
  });

  processToggle?.addEventListener("click", () => {
    const open = processBody.hidden;
    processBody.hidden = !open;
    processToggle.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (event) => {
    const copyCode = event.target.closest(".code-copy");
    if (copyCode) {
      const code = copyCode.closest(".code-block")?.querySelector("code");
      if (code) navigator.clipboard.writeText(code.innerText).then(() => {
        const original = copyCode.textContent;
        copyCode.textContent = "已复制";
        setTimeout(() => { copyCode.textContent = original; }, 1400);
      }).catch(() => showToast("复制失败，请手动选择"));
      return;
    }

    const cite = event.target.closest(".cite");
    if (cite) {
      if (body.dataset.state !== "final") { showToast("最终总结生成后可查看参考来源"); return; }
      const target = document.getElementById("ref-" + cite.dataset.ref);
      if (!target) return;
      const wrapper = target.closest("details");
      if (wrapper) wrapper.open = true;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("ref-flash");
      setTimeout(() => target.classList.remove("ref-flash"), 1600);
      return;
    }

    if (event.target.closest("[data-rec]")) showToast("原型：会把这句填入追问框");
  });

  document.getElementById("copy-all")?.addEventListener("click", () => {
    const answer = document.querySelector(".answer-body")?.innerText || "";
    navigator.clipboard.writeText(answer).then(() => showToast("已复制最终总结")).catch(() => showToast("复制失败，请手动选择"));
  });

  const readHash = () => {
    const parts = location.hash.replace(/^#/, "").split("-");
    return {
      theme: ["light", "dark"].includes(parts[0]) ? parts[0] : "light",
      state: ["final", "live"].includes(parts[1]) ? parts[1] : "final",
    };
  };

  const applyHash = () => {
    const { theme, state } = readHash();
    applyTheme(theme);
    applyState(state);
  };

  window.addEventListener("hashchange", applyHash);
  applyHash();
})();
</script>
</body>
</html>`;

fs.writeFileSync(path.join(here, "index.html"), html);
console.log("written", path.join(here, "index.html"), html.length, "bytes");
