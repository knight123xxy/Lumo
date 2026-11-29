#!/usr/bin/env node
/**
 * 把 content.json 渲染成静态 HTML。
 * 只用 Node 内置模块，不需要安装依赖，也不需要框架。
 * 用法：node build.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const siteDir = dirname(fileURLToPath(import.meta.url));
const content = JSON.parse(readFileSync(join(siteDir, "content.json"), "utf8"));

/** 把 __REPO__ / __DOCS__ / __ISSUES__ 之类的占位替换成真实地址 */
function url(value) {
  const { repo } = content;
  const map = {
    "__REPO__": repo.url,
    "__ISSUES__": repo.issuesUrl,
    "__DOCS__": repo.docsUrl,
    "__RELEASES__": repo.releasesUrl,
    "__COMPUTE__": content.compute.url,
  };
  return map[value] ?? value;
}

const esc = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 只允许文案里用 {b}…{/b}，不开放任意 HTML */
const rich = (value) => esc(value).replace(/\{b\}([\s\S]*?)\{\/b\}/g, "<b>$1</b>");

const icon = {
  play: "▶",
  image: "◨",
  audio: "♪",
  text: "字",
  mask: "◐",
  scissors: "✂",
  local: "◧",
  build: "⌥",
  edit: "✎",
  unlock: "∞",
};

const link = (item, cls = "") => {
  const href = url(item.href);
  const external = item.external || href.startsWith("http");
  return `<a${cls ? ` class="${cls}"` : ""} href="${esc(href)}"${external ? ' target="_blank" rel="noopener"' : ""}>${esc(item.label)}</a>`;
};

/* ---------------- 各板块 ---------------- */

const renderNav = () =>
  content.nav.map((item) => link(item)).join("\n        ");

const renderSkills = () =>
  content.skills.items
    .map(
      (skill, index) => `    <article class="skill" data-tone="${index % 6}">
      <div class="art" data-label="${esc(skill.label)}"></div>
      <div class="txt"><b>${esc(skill.name)}</b><p>${esc(skill.desc)}</p></div>
    </article>`
    )
    .join("\n");

const renderShowcase = () =>
  content.showcase.items
    .map(
      (item) => `    <a class="case" href="${esc(content.repo.releasesUrl)}" target="_blank" rel="noopener">
      <figure><img src="${esc(item.img)}" alt="${esc(item.name)}封面" loading="lazy" decoding="async"><span class="play">▶</span></figure>
      <b>${esc(item.name)}</b><span>${esc(item.desc)}</span>
    </a>`
    )
    .join("\n");

const renderBullets = (items, start = 1) =>
  items
    .map((text, index) => `        <li><i>${index + start}</i>${esc(text)}</li>`)
    .join("\n");

const renderTools = () =>
  content.tools.items
    .map(
      (tool) => `    <div class="tool"><div class="ico" aria-hidden="true">${icon[tool.icon] ?? "•"}</div><b>${esc(tool.name)}</b><p>${esc(tool.desc)}</p></div>`
    )
    .join("\n");

const renderNumbers = () =>
  content.numbers
    .map((item) => `    <div class="num"><strong>${esc(item.value)}</strong><span>${esc(item.label)}</span></div>`)
    .join("\n");

const renderTrust = () =>
  content.opensource.trust
    .map(
      (item) => `    <div class="oss-item"><div class="ico" aria-hidden="true">${icon[item.icon] ?? "•"}</div><b>${esc(item.name)}</b><p>${esc(item.desc)}</p></div>`
    )
    .join("\n");

const renderFaq = () =>
  content.faq.items
    .map((item) => `    <details class="q"><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`)
    .join("\n");

const renderFooterCols = () =>
  content.footer.columns
    .map(
      (col) => `        <div class="fcol"><b>${esc(col.title)}</b>${col.links.map((l) => link(l)).join("")}</div>`
    )
    .join("\n");

const renderChips = () =>
  content.hero.demo.chips
    .map((chip) => `          <span class="chip">${rich(chip)}</span>`)
    .join("\n");

const renderSubs = () =>
  content.editable.subs
    .map(
      (line) =>
        `      <div class="sentence${line.focus ? " focus" : ""}"><span class="time">${esc(line.time)}</span>${esc(line.text)}</div>`
    )
    .join("\n");

const renderMotion = () =>
  content.editable.motion
    .map((line) => `      <div class="sentence dashed">${esc(line)}</div>`)
    .join("\n");

const renderVisualLabels = (labels) =>
  labels.map((label) => `      <div class="v-label">${esc(label)}</div>`).join("\n");

/* ---------------- 页面 ---------------- */

const html = `<!doctype html>
<html lang="${content.site.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(content.site.title)}</title>
<meta name="description" content="${esc(content.site.description)}">
<link rel="canonical" href="${esc(content.site.canonical)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(content.site.title)}">
<meta property="og:description" content="${esc(content.site.description)}">
<meta property="og:image" content="${esc(content.site.canonical)}${esc(content.site.ogImage)}">
<meta property="og:locale" content="zh_CN">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="styles.css">
</head>
<body>

<div class="announce">${esc(content.announce.text)} · <b>${esc(content.announce.strong)}</b></div>

<header>
  <div class="wrap nav">
    <a class="brand" href="#top"><span class="mark" aria-hidden="true"></span>Lumo</a>
    <nav class="links" aria-label="主导航">
        ${renderNav()}
    </nav>
    <div class="nav-right">
      <a class="gh" href="${esc(content.repo.url)}" target="_blank" rel="noopener" aria-label="GitHub">
        <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A7.995 7.995 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>
        <span>GitHub</span>
      </a>
      <a class="btn btn-primary" href="#download">下载桌面版</a>
    </div>
  </div>
</header>

<main id="top">

<section class="hero wrap">
  <span class="eyebrow"><i aria-hidden="true"></i>${esc(content.hero.eyebrow)}</span>
  <h1>${esc(content.hero.titleLead)}<em>${esc(content.hero.titleEm)}</em>${esc(content.hero.titleTail)}</h1>
  <p class="lede">${esc(content.hero.lede)}</p>
  <div class="hero-cta">
    <a class="btn btn-primary" href="#download">下载桌面版</a>
    <a class="btn btn-ghost" href="${esc(content.repo.url)}" target="_blank" rel="noopener">在 GitHub 上加星</a>
    <a class="btn btn-ghost" href="#compute">${esc(content.compute.name)} ↗</a>
  </div>
  <p class="hero-note">${esc(content.hero.note)}</p>

  <div class="agent-copy">
    <div class="agent-line">
      <span class="agent-label">或把这句话发给你的 AI Agent</span>
      <div class="agent-box">
        <code id="agentPrompt">${esc(content.hero.agentPrompt)}</code>
        <button class="copy-btn" id="copyPrompt" type="button" aria-label="复制给 Agent 的话">复制</button>
      </div>
      <p class="agent-tip">${esc(content.hero.agentTip)}</p>
    </div>
  </div>

  <div class="stage">
    <div class="demo">
      <div class="demo-top"><span>${esc(content.hero.demo.title)}</span><span class="dots"><i></i><i></i><i></i></span></div>
      <div class="prompt">
        <span class="avatar" aria-hidden="true"></span>
        <div>
          <div class="bubble">${esc(content.hero.demo.user)}</div>
          <div class="attach"><span class="thumb" aria-hidden="true"></span>${esc(content.hero.demo.attach)}</div>
        </div>
      </div>
      <div class="reply">
        <div class="bubble reply-bubble">${esc(content.hero.demo.reply)}</div>
        <div class="chips">
${renderChips()}
        </div>
      </div>
      <div class="timeline" aria-hidden="true">
        <div class="track"><span>S1</span><div class="bars"><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i><i class="bar s"></i></div></div>
        <div class="track"><span>V1</span><div class="bars"><i class="bar v"></i><i class="bar v alt"></i><i class="bar v"></i><i class="bar v alt"></i><i class="bar v"></i><i class="bar v"></i><i class="bar v alt"></i></div></div>
        <div class="track"><span>A1</span><div class="bars"><i class="bar a"></i><i class="bar a"></i><i class="bar a"></i><i class="bar a"></i><i class="bar a"></i><i class="bar a"></i><i class="bar a"></i></div></div>
      </div>
    </div>
  </div>
</section>

<section id="skills" class="skills-section">
  <div class="wrap sec-head">
    <span class="kicker">${esc(content.skills.kicker)}</span>
    <h2>${esc(content.skills.title)}</h2>
    <p>${esc(content.skills.desc)}</p>
  </div>
  <div class="carousel" role="region" aria-label="技能卡片，可左右滑动">
${renderSkills()}
  </div>
  <p class="swipe-hint">${esc(content.skills.hint)}</p>
</section>

<section id="showcase" class="wrap">
  <div class="sec-head">
    <span class="kicker">${esc(content.showcase.kicker)}</span>
    <h2>${esc(content.showcase.title)}</h2>
    <p>${esc(content.showcase.desc)}</p>
  </div>
  <div class="cases">
${renderShowcase()}
  </div>
</section>

<section id="features" class="wrap">
  <div class="split">
    <div>
      <span class="kicker">${esc(content.agentSplit.kicker)}</span>
      <h3>${content.agentSplit.title}</h3>
      <p>${esc(content.agentSplit.desc)}</p>
      <ul class="bullets">
${renderBullets(content.agentSplit.bullets)}
      </ul>
    </div>
    <div class="visual">
      <div class="v-title">${esc(content.agentSplit.visualTitle)}</div>
      <div class="v-row"><div class="v-block hl"></div><div class="v-block"></div><div class="v-block"></div></div>
${renderVisualLabels(content.agentSplit.visualLabels.slice(0, 1))}
      <div class="v-line"></div>
      <div class="v-row"><div class="v-block or" style="height:34px"></div><div class="v-block" style="height:34px"></div></div>
${renderVisualLabels(content.agentSplit.visualLabels.slice(1, 2))}
      <div class="v-line"></div>
      <div class="v-row"><div class="v-block" style="height:26px"></div></div>
${renderVisualLabels(content.agentSplit.visualLabels.slice(2, 3))}
    </div>
  </div>
</section>

<section class="wrap">
  <div class="split flip">
    <div>
      <span class="kicker">${esc(content.editSplit.kicker)}</span>
      <h3>${content.editSplit.title}</h3>
      <p>${esc(content.editSplit.desc)}</p>
      <ul class="bullets">
${renderBullets(content.editSplit.bullets)}
      </ul>
    </div>
    <div class="visual">
      <div class="v-title">${esc(content.editSplit.visualTitle)}</div>
      <div class="v-row"><div class="v-block" style="height:44px"></div><div class="v-block" style="height:44px"></div><div class="v-block" style="height:44px"></div><div class="v-block" style="height:44px"></div></div>
${renderVisualLabels(content.editSplit.visualLabels.slice(0, 1))}
      <div class="v-line"></div>
      <div class="v-row">
        <div class="v-block tone-1" style="height:24px"></div>
        <div class="v-block tone-2" style="height:24px"></div>
        <div class="v-block tone-3" style="height:24px"></div>
        <div class="v-block tone-4" style="height:24px"></div>
      </div>
${renderVisualLabels(content.editSplit.visualLabels.slice(1, 2))}
    </div>
  </div>
</section>

<section id="editable" class="wrap">
  <div class="sec-head">
    <span class="kicker">${esc(content.editable.kicker)}</span>
    <h2>${esc(content.editable.title)}</h2>
    <p>${esc(content.editable.desc)}</p>
  </div>
  <div class="edit-demo">
    <div class="sub-panel">
      <h4>${esc(content.editable.subsTitle)}</h4>
${renderSubs()}
      <div class="swatches" aria-hidden="true">
        <span class="sw" style="background:#14171c"></span>
        <span class="sw" style="background:#5b5ef0"></span>
        <span class="sw" style="background:#8f92f5"></span>
        <span class="sw" style="background:#ffa630"></span>
        <span class="sw" style="background:#e8e9ed"></span>
      </div>
    </div>
    <div class="sub-panel">
      <h4>${esc(content.editable.motionTitle)}</h4>
${renderMotion()}
      <p class="motion-note">${esc(content.editable.motionNote)}</p>
    </div>
  </div>
</section>

<section id="tools" class="wrap">
  <div class="sec-head">
    <span class="kicker">${esc(content.tools.kicker)}</span>
    <h2>${esc(content.tools.title)}</h2>
  </div>
  <div class="tools">
${renderTools()}
  </div>
</section>

<section id="compute" class="wrap">
  <div class="partner">
    <div>
      <span class="kicker">Compute partner</span>
      <div class="brandline"><i aria-hidden="true"></i>${esc(content.compute.name)} · ${esc(content.compute.latin)}</div>
      <h3>模型调用，交给${esc(content.compute.name)}</h3>
      <p>Lumo 的生成能力由${esc(content.compute.name)}提供算力支持。文本、视频、图片主流模型一处可用，价格对官方有折扣，接口兼容 OpenAI，现有代码基本不用改。</p>
      <ul class="partner-pts">
        <li><i aria-hidden="true">✓</i>文本、视频、图片三大类模型都在同一处调用</li>
        <li><i aria-hidden="true">✓</i>${esc(content.compute.discountLine)}</li>
        <li><i aria-hidden="true">✓</i>OpenAI 兼容接口，换一个 base URL 就能接</li>
        <li><i aria-hidden="true">✓</i>废片不计费，调试时不用心疼额度</li>
      </ul>
      <a class="btn btn-ghost compute-cta" href="${esc(content.compute.url)}" target="_blank" rel="noopener">查看${esc(content.compute.name)}价格 →</a>
    </div>
    <div class="price-card">
      <div class="ph"><b>对官方 4 折起</b><span>元/百万 token · 输入价</span></div>
      <div class="price-row"><span>deepseek-v4.1-flash</span><em>0.47</em></div>
      <div class="price-row"><span>glm-5.3</span><em>3.30</em></div>
      <div class="price-row"><span>qwen3.8-flash</span><em>0.47</em></div>
      <div class="price-row"><span>kimi-k3</span><em>11.74</em></div>
      <div class="ph ph-sub"><b>视频与图片</b><span>元/秒 · 元/张</span></div>
      <div class="price-row"><span>Seedance 2.0 · 720P</span><em>0.40</em></div>
      <div class="price-row"><span>Seedance 2.5 · 1080P</span><em>1.70</em></div>
      <div class="price-row"><span>gpt-image-2.5</span><em>0.019</em></div>
      <div class="price-foot">价格以${esc(content.compute.name)}官方页面为准，此处仅示例。Lumo 客户端内下单调价同源。</div>
    </div>
  </div>
</section>

<section class="wrap">
  <div class="numbers">
${renderNumbers()}
  </div>
</section>

<section id="opensource" class="wrap">
  <div class="oss-head">
    <span class="kicker">${esc(content.opensource.kicker)}</span>
    <h2>${esc(content.opensource.title)}</h2>
    <p class="oss-lede">${esc(content.opensource.lede)}</p>
    <div class="oss-actions">
      <a class="btn btn-ink" href="${esc(content.repo.url)}" target="_blank" rel="noopener">${esc(content.opensource.primaryCta)} ↗</a>
      <a class="btn btn-ghost" href="${esc(content.repo.url)}" target="_blank" rel="noopener">${esc(content.opensource.secondaryCta)}</a>
    </div>
  </div>

  <div class="oss-grid">
${renderTrust()}
  </div>

  <div class="oss-bottom">
    <div class="oss-code">
      <div><span class="cmt"># 克隆并本地运行</span></div>
      <div><span class="cmd">git clone</span> ${esc(content.repo.cloneUrl)}</div>
      <div><span class="cmd">cd</span> lumo &amp;&amp; <span class="cmd">bun install</span></div>
      <div><span class="cmd">bun run dev</span></div>
    </div>
    <div class="oss-note">
      <b>${esc(content.opensource.noteTitle)}</b>
      <p>${esc(content.opensource.noteText)}</p>
      <p class="oss-license">${esc(content.opensource.licenseLine)}</p>
    </div>
  </div>
</section>

<section id="download" class="wrap">
  <div class="download">
    <h2>${esc(content.download.title)}</h2>
    <p>${esc(content.download.desc)}</p>
    <div class="dl-row">
      <a class="dl" href="${esc(content.repo.releasesUrl)}" target="_blank" rel="noopener"><div><b>${esc(content.release.macos.label)}</b><span>${esc(content.release.macos.note)}</span></div></a>
      <a class="dl" href="${esc(content.repo.releasesUrl)}" target="_blank" rel="noopener"><div><b>${esc(content.release.windows.label)}</b><span>${esc(content.release.windows.note)}</span></div></a>
    </div>
    <p class="dl-foot">当前版本 ${esc(content.release.version)} · 安装包${esc(content.release.size)} · ${esc(content.download.foot)}</p>
  </div>
</section>

<section id="faq" class="wrap">
  <div class="sec-head"><span class="kicker">${esc(content.faq.kicker)}</span><h2>${esc(content.faq.title)}</h2></div>
  <div class="faq">
${renderFaq()}
  </div>
</section>

<section class="final wrap">
  <h2>${content.final.title}</h2>
  <div class="hero-cta">
    <a class="btn btn-primary" href="#download">${esc(content.final.primary)}</a>
    <a class="btn btn-ink" href="#skills">${esc(content.final.secondary)}</a>
  </div>
</section>

</main>

<footer class="footer">
  <div class="wrap">
    <div class="footer-grid">
      <div>
        <a class="brand" href="#top"><span class="mark" aria-hidden="true"></span>Lumo</a>
        <p class="footer-tagline">${esc(content.footer.tagline)}</p>
      </div>
      <div class="footer-cols">
${renderFooterCols()}
      </div>
    </div>
    <div class="copy"><span>${esc(content.footer.copyright)}</span><span>${esc(content.footer.rights)}</span></div>
  </div>
</footer>

<script src="main.js" defer></script>
</body>
</html>
`;

/* ---------------- 输出 ---------------- */

const outDir = join(siteDir, "dist");
mkdirSync(join(outDir, "assets"), { recursive: true });
mkdirSync(join(outDir, "cases"), { recursive: true });

writeFileSync(join(outDir, "index.html"), html, "utf8");
copyFileSync(join(siteDir, "styles.css"), join(outDir, "styles.css"));
copyFileSync(join(siteDir, "main.js"), join(outDir, "main.js"));
for (const name of readdirSync(join(siteDir, "assets"))) {
  copyFileSync(join(siteDir, "assets", name), join(outDir, "assets", name));
}
if (existsSync(join(siteDir, "cases"))) {
  for (const name of readdirSync(join(siteDir, "cases"))) {
    copyFileSync(join(siteDir, "cases", name), join(outDir, "cases", name));
  }
}
// 二级页面（404）也要有，静态托管才不会返回平台默认页
const notFound = html
  .replace(/<title>[^<]*<\/title>/, "<title>页面不存在 · Lumo</title>")
  .replace(/<main id="top">[\s\S]*<\/main>/, `<main id="top"><section class="hero wrap"><h1>页面走丢了</h1><p class="lede">这个地址没有内容，回首页看看。</p><div class="hero-cta"><a class="btn btn-primary" href="/">回到首页</a></div></section></main>`);
writeFileSync(join(outDir, "404.html"), notFound, "utf8");

const bytes = Buffer.byteLength(html, "utf8");
console.log(`已生成 dist/index.html（${(bytes / 1024).toFixed(1)} KB）`);