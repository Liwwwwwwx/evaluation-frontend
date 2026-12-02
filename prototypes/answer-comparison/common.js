/* 同题回答对比原型共用：真实数据读取、评分口径、最小 Markdown 渲染 */
window.ACU = (function () {
  const SOURCES = [
    { key: "product", name: "产品回答", short: "产品", tag: "本次评测", tone: "product" },
    { key: "deepSeekScore", name: "DeepSeek 回答", short: "DeepSeek", tag: "deepseek-chat", tone: "ds" },
    { key: "qwenScore", name: "千问 回答", short: "千问", tag: "qwen3.8-flash", tone: "qw" },
  ];
  const JUDGES = [
    { key: "deepSeekScore", name: "DeepSeek 评委", short: "DeepSeek", tone: "ds" },
    { key: "qwenScore", name: "千问 评委", short: "千问", tone: "qw" },
  ];

  const rows = () => (window.AC && window.AC.rows) || [];
  const row = (key) => rows().find((r) => r.key === key);
  const product = () => row("product");
  const judge = (rowKey, judgeKey) => (row(rowKey) && row(rowKey).judges && row(rowKey).judges[judgeKey]) || null;

  const valid = (n) => typeof n === "number" && Number.isFinite(n);
  const fmt = (n) => (!valid(n) ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(1));
  const delta = (score, base) => (valid(score) && valid(base) ? Math.round((score - base) * 10) / 10 : null);
  const deltaText = (d) => {
    if (d === null) return "—";
    if (d === 0) return "持平";
    return (d > 0 ? "+" : "−") + fmt(Math.abs(d));
  };
  const deltaTone = (d) => (d === null ? "none" : d > 0 ? "up" : d < 0 ? "down" : "flat");
  const rounds = (j) => (j && Array.isArray(j.rounds) ? j.rounds : []);

  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const MATH = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))/g;

  function inline(text) {
    const math = [];
    let s = String(text == null ? "" : text).replace(MATH, (m) => {
      math.push(m);
      return "\u0000M" + (math.length - 1) + "\u0000";
    });
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(（])\*([^*\n]+)\*(?=[\s)）。，、；：]|$)/g, "$1<em>$2</em>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    s = s.replace(/(^|[\s（(])(https?:\/\/[^\s<>()（）]+)/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>');
    s = s.replace(/\u0000M(\d+)\u0000/g, (_, i) => esc(math[Number(i)]));
    return s;
  }

  function splitRow(line) {
    return line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
  }

  const isTableLine = (l) => /^\|.*\|$/.test(l.trim());
  const isTableSep = (l) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l.trim());

  function renderMarkdown(text) {
    const lines = String(text == null ? "" : text).replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let para = [];
    let list = null; // {type, items}
    const flushPara = () => {
      if (para.length) {
        out.push("<p>" + para.map(inline).join("<br>") + "</p>");
        para = [];
      }
    };
    const flushList = () => {
      if (list) {
        out.push("<" + list.type + ">" + list.items.map((i) => "<li>" + inline(i) + "</li>").join("") + "</" + list.type + ">");
        list = null;
      }
    };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.trim();
      if (!line) {
        flushPara();
        flushList();
        continue;
      }
      if (/^```/.test(line)) {
        flushPara();
        flushList();
        const body = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) body.push(lines[i++]);
        out.push('<pre class="md-pre"><code>' + esc(body.join("\n")) + "</code></pre>");
        continue;
      }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) {
        flushPara();
        flushList();
        const n = h[1].length;
        out.push("<h" + n + ">" + inline(h[2]) + "</h" + n + ">");
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
        flushPara();
        flushList();
        out.push("<hr>");
        continue;
      }
      if (isTableLine(raw) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushPara();
        flushList();
        const head = splitRow(raw);
        i++;
        const body = [];
        while (i + 1 < lines.length && isTableLine(lines[i + 1])) {
          i++;
          body.push(splitRow(lines[i]));
        }
        out.push(
          '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
            head.map((c) => "<th>" + inline(c) + "</th>").join("") +
            "</tr></thead><tbody>" +
            body.map((r) => "<tr>" + r.map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") +
            "</tbody></table></div>"
        );
        continue;
      }
      const ul = /^[-*]\s+(.*)$/.exec(line);
      const ol = /^\d+[.)]\s+(.*)$/.exec(line);
      if (ul || ol) {
        flushPara();
        const type = ul ? "ul" : "ol";
        if (!list || list.type !== type) {
          flushList();
          list = { type, items: [] };
        }
        list.items.push((ul || ol)[1]);
        continue;
      }
      if (/^>\s?/.test(line)) {
        flushPara();
        flushList();
        out.push("<blockquote>" + inline(line.replace(/^>\s?/, "")) + "</blockquote>");
        continue;
      }
      if (/^(\\\[|\$\$)/.test(line)) {
        flushPara();
        flushList();
        const close = line.startsWith("$$") ? "$$" : "\\]";
        const body = [line];
        while (!body[body.length - 1].trim().endsWith(close) && i + 1 < lines.length) body.push(lines[++i]);
        out.push('<div class="math-line">' + esc(body.join("\n")) + "</div>");
        continue;
      }
      if (list) {
        flushList();
      }
      para.push(line);
    }
    flushPara();
    flushList();
    return out.join("\n");
  }

  function typeset(root) {
    if (!window.renderMathInElement) return;
    try {
      window.renderMathInElement(root, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
          { left: "$", right: "$", display: false },
        ],
        throwOnError: false,
        ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
      });
    } catch (e) {
      /* 原型容错 */
    }
  }

  function mountAnswers(selector) {
    document.querySelectorAll(selector).forEach((el) => {
      const text = el.getAttribute("data-answer");
      const src = row(text);
      el.innerHTML = src && src.answer ? renderMarkdown(src.answer) : '<p class="empty">没有保存回答原文。</p>';
      typeset(el);
    });
  }

  function shell(active) {
    return (
      '<aside class="shell-nav">' +
      '<div class="brand"><span class="brand-en">SCIENCE</span><span class="brand-cn">评测平台</span></div>' +
      '<nav>' +
      ["新建测评", "运行记录", "题库", "测评批次", "测评日报", "测评助手"]
        .map((t, i) => '<a class="nav-i' + (t === active ? " active" : "") + '" href="#">' + t + "</a>")
        .join("") +
      "</nav>" +
      '<div class="nav-foot"><span class="avatar">A</span><span>admin</span></div>' +
      "</aside>"
    );
  }

  return { SOURCES, JUDGES, rows, row, product, judge, valid, fmt, delta, deltaText, deltaTone, rounds, renderMarkdown, typeset, mountAnswers, shell };
})();
