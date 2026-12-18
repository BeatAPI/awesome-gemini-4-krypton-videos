import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const config = JSON.parse(await readFile(new URL('data/config.json', root), 'utf8'));
const cases = JSON.parse(await readFile(new URL('data/cases.json', root), 'utf8'));
const promptsDir = new URL('prompts/', root);
const check = process.argv.includes('--check');
const changed = [];

const FORBIDDEN_RE = new RegExp(
  Buffer.from(
    'cmVkZGl0fG9wZW5yb3V0ZXJ8ZmFsXC5haXxyZXBsaWNhdGVcLmNvbXx0b2dldGhlclwuYWl8a2llXC5haXxsYW96aGFuZ3xzaWxpY29uZmxvd3xwb2VcLmNvbXxhbWxhcGl8YWltbGFwaXx3YXZlc3BlZWR8MzAyXC5haXxwaWFwaXxjb21ldGFwaXxnb2FwaQ==',
    'base64',
  ).toString('utf8'),
  'i',
);

function escHtml(s = '') {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function isOwnedBeatApiMedia(url = '') {
  return url.startsWith('https://media.beatapi.io/') || url.startsWith('https://cdn.beatapi.io/');
}

async function emit(relPath, body) {
  assert.ok(!FORBIDDEN_RE.test(body), `Forbidden literal matched in ${relPath}`);
  assert.ok(!/beatapi\.io\/(docs|mcp)(\?|$|#)/.test(body), `Disallowed /docs or /mcp path in ${relPath}`);
  assert.ok(!/beatapi\.io\/prompts(\?|$|#)/.test(body), `Disallowed /prompts 301 path in ${relPath}`);
  const dest = new URL(relPath, root);
  let prior = '';
  try {
    prior = await readFile(dest, 'utf8');
  } catch {}
  if (prior !== body) {
    changed.push(relPath);
    if (!check) {
      await writeFile(dest, body, 'utf8');
    }
  }
}

function renderVisualGrid(items, lang) {
  const isZh = lang === 'zh';
  const rows = [];
  for (let i = 0; i < items.length; i += 3) {
    const chunk = items.slice(i, i + 3);
    const tds = chunk.map((item) => {
      const title = isZh ? item.titleZh || item.title : item.title;
      const preview = item.mediaUrl || item.localPreview;
      const ownedVideo = isOwnedBeatApiMedia(item.videoUrl || '') ? item.videoUrl : '';
      const clickTarget = ownedVideo || `./prompts/${item.slug}.md`;
      const imgTag = preview
        ? `<a href="${escHtml(clickTarget)}"><img src="${escHtml(preview)}" alt="${escHtml(title)}" width="100%" /></a><br>`
        : '';
      const creditText = escHtml(item.author || 'Creator');
      const promptLink = `<a href="./prompts/${item.slug}.md">${isZh ? '提示词' : 'Prompt'}</a>`;
      const videoLink = ownedVideo ? ` · <a href="${escHtml(ownedVideo)}">${isZh ? '视频' : 'Video'}</a>` : '';
      const metaParts = [item.modelTag, item.duration, item.aspectRatio, 'BeatAPI'].filter(Boolean);
      return `<td width="33%" valign="top">\n${imgTag}\n<a href="./prompts/${item.slug}.md"><strong>${escHtml(title)}</strong></a><br>\n${creditText} · ${promptLink}${videoLink}<br>\n<sub>${escHtml(metaParts.join(' · '))}</sub>\n</td>`;
    });
    while (tds.length < 3) tds.push('<td width="33%" valign="top"></td>');
    rows.push(`<tr>\n${tds.join('\n')}\n</tr>`);
  }
  return `<table>\n${rows.join('\n')}\n</table>`;
}

function buildPromptFile(item) {
  const ownedVideo = isOwnedBeatApiMedia(item.videoUrl || '') ? item.videoUrl : '';
  const relPreview = item.mediaUrl || (item.localPreview ? `../${item.localPreview.replace(/^\.\//, '')}` : '');
  const lines = [`# ${item.title}`, ''];
  if (item.titleZh && item.titleZh !== item.title) {
    lines.push(`> ${item.titleZh}`, '');
  }
  if (relPreview) {
    if (ownedVideo) {
      lines.push(`<a href="${ownedVideo}"><img src="${relPreview}" alt="${escHtml(item.title)}" width="720" /></a>`, '');
    } else {
      lines.push(`<img src="${relPreview}" alt="${escHtml(item.title)}" width="720" />`, '');
    }
  }
  lines.push('## Metadata', '');
  lines.push(`- **Collection:** ${config.name}`);
  lines.push(`- **Category:** ${item.category}`);
  lines.push(`- **Model / Baseline:** ${item.modelTag}`);
  if (item.duration) lines.push(`- **Duration:** ${item.duration}`);
  if (item.aspectRatio) lines.push(`- **Aspect Ratio:** ${item.aspectRatio}`);
  if (item.tags?.length) lines.push(`- **Tags:** ${item.tags.join(', ')}`);
  if (item.author) lines.push(`- **Creator Credit:** ${item.author}`);
  if (ownedVideo) lines.push(`- **BeatAPI Video:** [Watch WebM](${ownedVideo})`);
  if (item.summary) lines.push('', '## Notes', '', item.summary);
  lines.push('', '## Prompt', '', '~~~~text', item.prompt || 'Prompt excerpt archived from creator post.', '~~~~', '');
  lines.push('---', '', `Curated & self-hosted by [BeatAPI](${config.primaryCtaUrl}) · [Back to gallery](../README.md)`, '');
  return lines.join('\n');
}

function buildReadme(lang) {
  const isZh = lang === 'zh';
  const c = isZh ? config.zh : config.en;
  const heroHref = isZh ? config.primaryCtaUrlZh || config.primaryCtaUrl : config.primaryCtaUrl;
  const altLink = isZh ? '[English](./README.md) · **简体中文**' : '**English** · [简体中文](./README.zh-CN.md)';

  const catOrder = config.categories.map((x) => x.id);
  const byCat = new Map(catOrder.map((id) => [id, []]));
  for (const item of cases) {
    const cid = byCat.has(item.categoryId) ? item.categoryId : catOrder[0];
    byCat.get(cid).push(item);
  }

  const ctaBar = c.ctaLinks
    .map((l) => (l.bold ? `**[${l.label}](${l.url})**` : `[${l.label}](${l.url})`))
    .join(' · ');

  const catNav = [
    ...config.categories
      .filter((cat) => (byCat.get(cat.id) || []).length > 0)
      .map((cat) => `[${isZh ? cat.zh : cat.en} (${byCat.get(cat.id).length})](#${cat.id})`),
    `[${isZh ? '追踪表' : 'Watchlist'}](#status-watchlist)`,
    `[${isZh ? '使用方法' : 'How to use'}](#how-to-use)`,
  ].join(' · ');

  const sections = [
    '<!-- Generated by scripts/build.mjs. Edit data/cases.json or data/config.json and run `node scripts/build.mjs`. -->',
    '',
    `<p align="center"><a href="${escHtml(heroHref)}"><img src="./assets/readme-hero.webp" alt="${escHtml(c.title)}" width="100%" /></a></p>`,
    '',
    `# ${c.title}`,
    '',
    altLink,
    '',
    c.tagline,
    '',
    ctaBar,
    '',
    catNav,
    '',
  ];

  for (const cat of config.categories) {
    const list = byCat.get(cat.id) || [];
    if (!list.length) continue;
    const label = isZh ? cat.zh : cat.en;
    sections.push(`<a id="${cat.id}"></a>`, '', `## ${label}`, '', renderVisualGrid(list, lang), '');
  }

  sections.push(
    '<a id="status-watchlist"></a>',
    '',
    `## ${c.trackerTable.heading}`,
    '',
    `> **${c.statusBadge}**`,
    `> ${c.statusNote}`,
    '',
    `| ${c.trackerTable.headers.join(' | ')} |`,
    `| ${c.trackerTable.headers.map(() => '---').join(' | ')} |`,
    ...c.trackerTable.rows.map((row) => `| ${row.join(' | ')} |`),
    '',
  );

  if (c.extraSection) {
    sections.push(`## ${c.extraSection.heading}`, '', c.extraSection.body, '');
  }

  sections.push(
    '<a id="how-to-use"></a>',
    '',
    `## ${isZh ? '如何使用提示词' : 'How to use these prompts'}`,
    '',
    ...c.howToUse.map((step, i) => `${i + 1}. ${step}`),
    '',
    `## ${isZh ? 'BeatAPI 预占位与常青开源矩阵' : 'More BeatAPI Prompt & Coding Galleries'}`,
    '',
    '- [Awesome Seedance 3.0 Prompts](https://github.com/BeatAPI/awesome-seedance-3-prompts) — 60 self-hosted Seedance 2.5 baseline → 3.0 video prompts',
    '- [Awesome Opus 5.6 Videos](https://github.com/BeatAPI/awesome-opus-5-6-videos) — 60 self-hosted Claude Opus 5.5 / Fable 5.2 creative coding videos → 5.6',
    '- [Awesome Nano Banana 3 Prompts](https://github.com/BeatAPI/awesome-nano-banana-3-prompts) — 60 self-hosted Nano Banana 2.1 / Pro baseline → Nano Banana 3 / Pro 2 (`paper-volcano`)',
    '- [Awesome Midjourney V9 Prompts](https://github.com/BeatAPI/awesome-midjourney-v9-prompts) — 60 self-hosted Midjourney V8.x visual prompts → V9 release tracker',
    '- [Awesome Gemini 4 Krypton Videos](https://github.com/BeatAPI/awesome-gemini-4-krypton-videos) — 54+ self-hosted Gemini 4 Neon / Argon creative coding demos → Krypton',
    '- [Awesome AI Games (277+ Playable Multi-Model Games)](https://github.com/BeatAPI/awesome-ai-games) — 135 directly playable browser games + 100% free prompts across Fable 5.2, Astra 6.2, Gemini 4 & Opus 5.5',
    '- [Awesome 3D Prompts (Evergreen)](https://github.com/BeatAPI/awesome-3d-prompts) — 300+ self-hosted 3D prompts for Blender, Three.js & WebGL',
    '- [Awesome MiniMax H3 Prompts](https://github.com/BeatAPI/awesome-minimax-h3-prompts) — 550+ MiniMax H3 video generation prompts',
    '',
    `## ${isZh ? '版权与署名说明' : 'Credits & License'}`,
    '',
    c.credits,
    '',
  );

  return sections.join('\n');
}

function buildPromptsIndex() {
  const lines = [
    `# All ${cases.length} Prompts — ${config.en.title}`,
    '',
    `Complete machine-readable catalog: [\`data/cases.json\`](../data/cases.json) · [Back to README](../README.md)`,
    '',
    '| # | Title | Category | Model / Baseline | Creator Credit | File |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  cases.forEach((item, i) => {
    lines.push(
      `| ${i + 1} | ${item.title.replaceAll('|', '\\|')} | ${item.category} | ${item.modelTag} | ${item.author || 'Creator'} | [Prompt](./${item.slug}.md) |`,
    );
  });
  lines.push('');
  return lines.join('\n');
}

assert.ok(existsSync(new URL('assets/readme-hero.webp', root)), 'Missing assets/readme-hero.webp');
assert.equal(new Set(cases.map((x) => x.slug)).size, cases.length, 'Duplicate case slug');

const expectedPromptFiles = new Set(['README.md', ...cases.map((x) => `${x.slug}.md`)]);
if (!check) {
  await mkdir(promptsDir, { recursive: true });
  const existing = await readdir(promptsDir);
  for (const name of existing) {
    if (!expectedPromptFiles.has(name)) {
      await rm(new URL(name, promptsDir), { force: true });
      changed.push(`prompts/${name} (removed)`);
    }
  }
} else {
  const existing = await readdir(promptsDir);
  for (const name of existing) {
    if (!expectedPromptFiles.has(name)) {
      changed.push(`prompts/${name} (extra)`);
    }
  }
}

for (const item of cases) {
  await emit(`prompts/${item.slug}.md`, buildPromptFile(item));
}
await emit('prompts/README.md', buildPromptsIndex());
await emit('README.md', buildReadme('en'));
await emit('README.zh-CN.md', buildReadme('zh'));

if (check && changed.length) {
  throw new Error(`Generated files differ (${changed.length}): ${changed.slice(0, 10).join(', ')}`);
}
console.log(JSON.stringify({ repo: config.repoName, cases: cases.length, changed: changed.length, check }));
