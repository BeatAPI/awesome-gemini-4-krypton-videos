import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const config = JSON.parse(await readFile(new URL('data/config.json', root), 'utf8'));
const cases = JSON.parse(await readFile(new URL('data/cases.json', root), 'utf8'));
const promptsDir = new URL('prompts/', root);

function escHtml(s = '') {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function slugifyId(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
}

function anchorId(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function excerpt(s = '', max = 140) {
  const clean = String(s).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trimEnd() + '…';
}

function renderVisualGrid(items, lang) {
  const rows = [];
  for (let i = 0; i < items.length; i += 3) {
    const chunk = items.slice(i, i + 3);
    const tds = chunk.map((item) => {
      const title = lang === 'zh' ? (item.titleZh || item.title) : item.title;
      const linkTarget = item.videoUrl || item.imageUrl || item.sourceUrl || `./prompts/${item.slug}.md`;
      const imgTag = item.thumbnailUrl
        ? `<a href="${escHtml(linkTarget)}"><img src="${escHtml(item.thumbnailUrl)}" alt="${escHtml(title)}" width="100%"></a><br>`
        : '';
      const creatorLink = item.sourceUrl
        ? `<a href="${escHtml(item.sourceUrl)}">${escHtml(item.author || 'Source')}</a>`
        : escHtml(item.author || 'Curated');
      const promptLink = `<a href="./prompts/${item.slug}.md">${lang === 'zh' ? '完整提示词' : 'Full prompt'}</a>`;
      const mediaLink = item.videoUrl
        ? ` · <a href="${escHtml(item.videoUrl)}">${lang === 'zh' ? '视频' : 'Video'}</a>`
        : '';
      const metaParts = [item.modelTag, item.duration, item.aspectRatio, ...(item.tags || []).slice(0, 2)].filter(Boolean);
      const metaLine = metaParts.length ? `<br><sub>${escHtml(metaParts.join(' · '))}</sub>` : '';
      return `<td width="33%" valign="top">\n${imgTag}<a href="./prompts/${item.slug}.md"><strong>${escHtml(title)}</strong></a><br>\n${creatorLink} · ${promptLink}${mediaLink}${metaLine}\n</td>`;
    });
    while (tds.length < 3) tds.push('<td width="33%" valign="top"></td>');
    rows.push(`<tr>\n${tds.join('\n')}\n</tr>`);
  }
  return `<table>\n${rows.join('\n')}\n</table>`;
}

function renderTextCards(items, lang) {
  return items.map((item, idx) => {
    const title = lang === 'zh' ? (item.titleZh || item.title) : item.title;
    const summary = lang === 'zh' ? (item.summaryZh || item.summary || '') : (item.summary || '');
    const metaParts = [item.modelTag, ...(item.tags || [])].filter(Boolean).join(' · ');
    const srcPart = item.sourceUrl
      ? `[${item.author || 'Source'}](${item.sourceUrl})`
      : (item.author || 'Curated Blueprint');
    const lines = [
      `### ${idx + 1}. [${title}](./prompts/${item.slug}.md)`,
      '',
    ];
    if (summary) lines.push(summary, '');
    lines.push(
      '<details>',
      `<summary><strong>${lang === 'zh' ? '查看提示词' : 'Prompt'}</strong> — ${escHtml(excerpt(item.prompt, 150))}</summary>`,
      '',
      '~~~~text',
      item.prompt || (lang === 'zh' ? '原作者未公开完整提示词，请查看原始帖子。' : 'Full prompt was not published by the creator; see original post.'),
      '~~~~',
      '',
      '</details>',
      '',
      `**${lang === 'zh' ? '模型基线' : 'Baseline'}:** ${metaParts || item.modelTag} · **${lang === 'zh' ? '来源' : 'Source'}:** ${srcPart} · [${lang === 'zh' ? '详情页' : 'Prompt file'}](./prompts/${item.slug}.md)`,
      '',
      '---',
      '',
    );
    return lines.join('\n');
  }).join('\n');
}

function buildPromptFile(item) {
  const lines = [
    `# ${item.title}`,
    '',
  ];
  if (item.titleZh && item.titleZh !== item.title) {
    lines.push(`> ${item.titleZh}`, '');
  }
  if (item.thumbnailUrl) {
    const linkTarget = item.videoUrl || item.imageUrl || item.sourceUrl || item.thumbnailUrl;
    lines.push(`<a href="${linkTarget}"><img src="${item.thumbnailUrl}" alt="${escHtml(item.title)}" width="720" /></a>`, '');
  }
  lines.push('## Metadata', '');
  lines.push(`- **Collection:** ${config.name}`);
  lines.push(`- **Category:** ${item.category}`);
  lines.push(`- **Model / Baseline:** ${item.modelTag}`);
  if (item.duration) lines.push(`- **Duration:** ${item.duration}`);
  if (item.aspectRatio) lines.push(`- **Aspect Ratio:** ${item.aspectRatio}`);
  if (item.tags?.length) lines.push(`- **Tags:** ${item.tags.join(', ')}`);
  if (item.author) {
    lines.push(`- **Creator:** ${item.sourceUrl ? `[${item.author}](${item.sourceUrl})` : item.author}`);
  }
  if (item.videoUrl) lines.push(`- **Video:** [Watch WebM](${item.videoUrl})`);
  if (item.summary) lines.push('', '## Notes', '', item.summary);
  lines.push('', '## Prompt', '', '~~~~text', item.prompt || 'Creator did not publish verbatim prompt; refer to the original source post.', '~~~~', '');
  lines.push('---', '', `Curated by [BeatAPI](${config.primaryCtaUrl}) · [Back to gallery](../README.md)`, '');
  return lines.join('\n');
}

function buildReadme(lang) {
  const isZh = lang === 'zh';
  const c = isZh ? config.zh : config.en;
  const altLink = isZh ? '[English](./README.md) · **简体中文**' : '**English** · [简体中文](./README.zh-CN.md)';

  // Group by category preserving config order
  const catOrder = config.categories.map((x) => x.id);
  const byCat = new Map(catOrder.map((id) => [id, []]));
  for (const item of cases) {
    const cid = byCat.has(item.categoryId) ? item.categoryId : catOrder[0];
    byCat.get(cid).push(item);
  }

  const tocLines = config.categories
    .filter((cat) => (byCat.get(cat.id) || []).length > 0)
    .map((cat) => {
      const label = isZh ? cat.zh : cat.en;
      return `- [${label}](#${anchorId(label)}) (${byCat.get(cat.id).length})`;
    });

  const sections = [
    '<!-- Generated by scripts/build.mjs. Edit data/cases.json or data/config.json and run `node scripts/build.mjs`. -->',
    '',
    `<p align="center"><a href="${config.primaryCtaUrl}"><img src="./assets/readme-hero.webp" alt="${escHtml(c.title)}" width="100%" /></a></p>`,
    '',
    `# ${c.title}`,
    '',
    altLink,
    '',
    c.tagline,
    '',
    c.ctaLinks.map((l) => `**[${l.label}](${l.url})**`).join(' · '),
    '',
    `> **${c.statusBadge}**`,
    `> ${c.statusNote}`,
    '',
  ];

  if (c.trackerTable?.rows?.length) {
    sections.push(`## ${c.trackerTable.heading}`, '');
    sections.push(`| ${c.trackerTable.headers.join(' | ')} |`);
    sections.push(`| ${c.trackerTable.headers.map(() => '---').join(' | ')} |`);
    for (const row of c.trackerTable.rows) {
      sections.push(`| ${row.join(' | ')} |`);
    }
    sections.push('');
  }

  sections.push(
    `## ${isZh ? '目录' : 'Contents'}`,
    '',
    ...tocLines,
    `- [${isZh ? '如何使用提示词' : 'How to use these prompts'}](#${anchorId(isZh ? '如何使用提示词' : 'How to use these prompts')})`,
    `- [${isZh ? 'BeatAPI 预占位与常青开源矩阵' : 'More BeatAPI Prompt & Coding Galleries'}](#${anchorId(isZh ? 'BeatAPI 预占位与常青开源矩阵' : 'More BeatAPI Prompt & Coding Galleries')})`,
    `- [${isZh ? '版权与署名说明' : 'Credits & License'}](#${anchorId(isZh ? '版权与署名说明' : 'Credits & License')})`,
    '',
  );

  for (const cat of config.categories) {
    const list = byCat.get(cat.id) || [];
    if (!list.length) continue;
    const label = isZh ? cat.zh : cat.en;
    sections.push(`## ${label}`, '');
    const visualItems = list.filter((x) => x.thumbnailUrl);
    const textItems = list.filter((x) => !x.thumbnailUrl);
    if (visualItems.length) {
      sections.push(renderVisualGrid(visualItems, lang), '');
    }
    if (textItems.length) {
      sections.push(renderTextCards(textItems, lang), '');
    }
  }

  if (c.extraSection) {
    sections.push(`## ${c.extraSection.heading}`, '', c.extraSection.body, '');
  }

  sections.push(
    `## ${isZh ? '如何使用提示词' : 'How to use these prompts'}`,
    '',
    ...c.howToUse.map((step, i) => `${i + 1}. ${step}`),
    '',
    `## ${isZh ? 'BeatAPI 预占位与常青开源矩阵' : 'More BeatAPI Prompt & Coding Galleries'}`,
    '',
    '- [Awesome Seedance 3.0 Prompts](https://github.com/BeatAPI/awesome-seedance-3-prompts) — Seedance 2.5 baseline → 3.0 video prompt tracker',
    '- [Awesome Opus 5.6 Videos](https://github.com/BeatAPI/awesome-opus-5-6-videos) — Claude Opus 5.5 / Fable 5.2 creative coding baseline → 5.6',
    '- [Awesome Nano Banana 3 Prompts](https://github.com/BeatAPI/awesome-nano-banana-3-prompts) — Nano Banana 2.1 / Pro baseline → Nano Banana 3 / Pro 2 (`paper-volcano`)',
    '- [Awesome Midjourney V9 Prompts](https://github.com/BeatAPI/awesome-midjourney-v9-prompts) — Midjourney V8.2 prompt blueprints → V9 release tracker',
    '- [Awesome Gemini 4 Krypton Videos](https://github.com/BeatAPI/awesome-gemini-4-krypton-videos) — Gemini 4 Neon / Argon creative coding baseline → Krypton',
    '- [Awesome 3D Prompts (Evergreen)](https://github.com/BeatAPI/awesome-3d-prompts) — 300+ source-backed 3D prompts for Blender, Three.js & WebGL',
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
    '| # | Title | Category | Model / Baseline | Source | File |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  cases.forEach((item, i) => {
    const src = item.sourceUrl ? `[${item.author || 'Link'}](${item.sourceUrl})` : (item.author || 'Curated');
    lines.push(`| ${i + 1} | ${item.title.replaceAll('|', '\\|')} | ${item.category} | ${item.modelTag} | ${src} | [Prompt](./${item.slug}.md) |`);
  });
  lines.push('');
  return lines.join('\n');
}

await rm(promptsDir, { recursive: true, force: true });
await mkdir(promptsDir, { recursive: true });

for (const item of cases) {
  item.slug = item.slug || slugifyId(item.id || item.title);
  await writeFile(new URL(`${item.slug}.md`, promptsDir), buildPromptFile(item), 'utf8');
}
await writeFile(new URL('README.md', promptsDir), buildPromptsIndex(), 'utf8');
await writeFile(new URL('README.md', root), buildReadme('en'), 'utf8');
await writeFile(new URL('README.zh-CN.md', root), buildReadme('zh'), 'utf8');

console.log(`Built ${config.repoName}: ${cases.length} cases -> README.md, README.zh-CN.md, prompts/`);
