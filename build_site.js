const fs = require('node:fs');
const path = require('node:path');
const { Marked, Renderer } = require('./vendor/marked.cjs');

// After deployment, set the public homepage URL here, with a trailing slash.
const PUBLIC_URL = 'https://stalwart-meerkat-682b99.netlify.app/';
const root = __dirname;
const output = path.join(root, 'dist');
const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const privateSite = (source.match(/<meta\b[^>]*>/gi) ?? []).some(tag =>
  /\bname\s*=\s*["']robots["']/i.test(tag) && /\bcontent\s*=\s*["'][^"']*\bnoindex\b/i.test(tag));
const publicUrl = PUBLIC_URL && new URL(`${PUBLIC_URL.replace(/\/+$/, '')}/`);
if (publicUrl && !['http:', 'https:'].includes(publicUrl.protocol)) throw new Error('PUBLIC_URL must be an HTTP(S) URL.');

const escape = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const origin = route => publicUrl ? new URL(route, publicUrl).href : '';

function scalar(value) {
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value.replace(/\s+#.*$/, '').trim();
}

function parsePost(input) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!match) throw new Error('Missing YAML front matter');
  const lines = match[1].split('\n');
  const fields = Object.create(null);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const field = /^([a-z][\w-]*):\s*(.*)$/i.exec(line);
    if (!field) throw new Error(`Invalid front-matter line: ${line}`);
    const [, key, value] = field;
    const continuation = [];
    while (index + 1 < lines.length && /^\s/.test(lines[index + 1])) {
      continuation.push(lines[++index].trim());
    }
    if (Object.hasOwn(fields, key)) throw new Error(`Duplicate front-matter field: ${key}`);
    fields[key] = /^[|>][+-]?$/.test(value)
      ? continuation.join(value[0] === '|' ? '\n' : ' ').trim()
      : scalar([value, ...continuation].join(' ').trim());
  }
  return { ...fields, body: text.slice(match[0].length) };
}

function readPosts() {
  const directory = path.join(root, 'content', 'posts');
  const routes = new Set();
  const posts = [];
  for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!file.isFile() || !/\.md$/i.test(file.name)) continue;
    try {
      const post = parsePost(fs.readFileSync(path.join(directory, file.name), 'utf8'));
      if (/^true$/i.test(post.draft ?? '')) continue;
      if (post.draft && !/^false$/i.test(post.draft)) throw new Error('draft must be true or false');
      const day = post.date?.slice(0, 10);
      const date = new Date(day);
      if (!post.title || !post.summary || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') || Number.isNaN(+date) || date.toISOString().slice(0, 10) !== day) {
        throw new Error('A title, summary and valid date are required');
      }
      const slug = file.name.replace(/\.md$/i, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');
      if (!slug || routes.has(slug)) throw new Error('Empty or duplicate page name');
      routes.add(slug);
      posts.push({ ...post, day, file: `${slug}.html`, route: `posts/${encodeURIComponent(slug)}.html` });
    } catch (error) {
      throw new Error(`${file.name}: ${error.message}`);
    }
  }
  return posts.sort((a, b) => b.day.localeCompare(a.day) || a.file.localeCompare(b.file));
}

function safeHref(value, prefix, media = false) {
  const target = String(value ?? '').trim();
  if (!target || /[\x00-\x1f\\]/.test(target)) return '';
  if (/^https?:\/\//i.test(target)) {
    try { return new URL(target).href; } catch { return ''; }
  }
  if (!media && /^(?:mailto:|tel:|#)/i.test(target)) return target;
  if (/^(?:\/\/|[\w+.-]+:)/.test(target) || target.split('/').some(segment => /^(?:\.\.|%2e)/i.test(segment))) return '';
  const relative = target.replace(/^\/?(?:\.\/)?/, '');
  return relative ? `${prefix}${relative}` : '';
}

function markdown(body, prefix) {
  const renderer = new Renderer();
  renderer.html = token => escape(token.text);
  renderer.link = function (token) {
    const text = this.parser.parseInline(token.tokens);
    const href = safeHref(token.href, prefix);
    return href ? `<a href="${escape(href)}">${text}</a>` : text;
  };
  renderer.image = token => {
    const src = safeHref(token.href, prefix, true);
    return src ? `<img src="${escape(src)}" alt="${escape(token.text)}" loading="lazy">` : escape(token.text);
  };
  renderer.table = function (token) {
    return `<div class="table-scroll">${Renderer.prototype.table.call(this, token)}</div>`;
  };
  return new Marked({ renderer }).parse(body);
}

function injectNews(html, href) {
  if (/<a\b[^>]*>\s*소식\s*<\/a>/i.test(html)) return html;
  const nav = /<header\b[^>]*>[\s\S]*?<\/nav\s*>/i;
  const link = `<a href="${href}">소식</a>`;
  if (nav.test(html)) return html.replace(nav, section => section.replace(/<\/nav\s*>/i, `${link}\n      </nav>`));
  return html.replace(/<\/footer\s*>/i, `${link}\n  </footer>`);
}

function existingChrome(tag, prefix, currentNews) {
  const element = source.match(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'i'))?.[0] ?? '';
  const linked = element.replace(/\b(href|src)="([^"]+)"/g, (_, attr, value) => {
    if (/^(?:[\w+.-]+:|\/\/)/.test(value)) return `${attr}="${value}"`;
    const target = value.startsWith('#') ? `index.html${value}` : value.replace(/^\//, '');
    return `${attr}="${prefix}${target}"`;
  });
  const news = `<a href="${prefix}news.html"${currentNews ? ' aria-current="page"' : ''}>소식</a>`;
  if (tag === 'header' && /<\/nav>/i.test(linked)) return linked.replace(/<\/nav>/i, `${news}\n      </nav>`);
  if (tag === 'footer' && !/<header\b[^>]*>[\s\S]*?<\/nav>/i.test(source)) return linked.replace(/<\/footer>/i, `${news}\n  </footer>`);
  return linked;
}

function documentPage({ title, summary, route, prefix, image, article, body }) {
  const canonical = origin(route);
  const fullTitle = `${title} | 통인익스프레스`;
  const shareImage = image && (origin(image) || safeHref(image, prefix, true));
  const json = article && JSON.stringify(article).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(fullTitle)}</title>
  <meta name="description" content="${escape(summary)}">
  ${privateSite ? '<meta name="robots" content="noindex, nofollow">' : ''}
  ${canonical ? `<link rel="canonical" href="${escape(canonical)}">` : '<!-- canonical and og:url are added when PUBLIC_URL is set. -->'}
  <meta property="og:type" content="${article ? 'article' : 'website'}">
  <meta property="og:title" content="${escape(fullTitle)}">
  <meta property="og:description" content="${escape(summary)}">
  <meta property="og:locale" content="ko_KR">
  ${canonical ? `<meta property="og:url" content="${escape(canonical)}">` : ''}
  ${shareImage ? `<meta property="og:image" content="${escape(shareImage)}">` : ''}
  ${json ? `<script type="application/ld+json">${json}</script>` : ''}
  <link rel="stylesheet" href="${prefix}style.css">
  <link rel="stylesheet" href="${prefix}news.css">
</head>
<body>
  <a class="skip" href="#main">본문으로 이동</a>
  ${existingChrome('header', prefix, !article)}
  <main id="main" class="wrap news-main" tabindex="-1">${body}</main>
  ${existingChrome('footer', prefix, !article)}
</body>
</html>\n`;
}

function imagePath(post) {
  const image = safeHref(post.image, '', true);
  if (/^https?:\/\//i.test(image)) return image;
  if (!image) return '';
  const file = path.resolve(root, image);
  return file.startsWith(`${path.join(root, 'images')}${path.sep}`) && fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? image : '';
}

function cover(image, prefix = '') {
  return image
    ? `<img class="news-cover" src="${escape(safeHref(image, prefix, true))}" alt="" loading="lazy" decoding="async">`
    : '<div class="news-cover" aria-hidden="true"></div>';
}

function meta(post) {
  return `<p class="news-meta"><time datetime="${escape(post.day)}">${escape(post.day)}</time>${post.category ? ` · ${escape(post.category)}` : ''}</p>`;
}

function newsPage(posts) {
  const cards = posts.map(post => `<article class="news-card">
    ${cover(post.image)}
    <div class="news-card-copy">${meta(post)}<h2><a href="${escape(post.route)}">${escape(post.title)}</a></h2><p>${escape(post.summary)}</p></div>
  </article>`).join('\n');
  const summary = '통인익스프레스의 소식과 이사 준비 안내를 확인하세요.';
  return documentPage({ title: '소식', summary, route: 'news.html', prefix: '', body: `
    <div class="news-heading"><h1>소식</h1><p class="muted">${summary}</p></div>
    ${cards ? `<div class="news-grid">${cards}</div>` : '<p>아직 올라온 소식이 없습니다.</p>'}` });
}

function detailPage(post) {
  const article = {
    '@context': 'https://schema.org', '@type': 'Article',
    headline: post.title, datePublished: post.day, description: post.summary,
    publisher: { '@type': 'Organization', name: '통인익스프레스' },
  };
  if (post.image) article.image = origin(post.image) || safeHref(post.image, '../', true);
  const quote = source.match(/<p\b[^>]*id="quote"[^>]*>\s*(<a\b[\s\S]*?<\/a>)/i)?.[1] ?? '';
  const phone = source.match(/<a\b[^>]*href="tel:[^"]+"[^>]*>[\s\S]*?<\/a>/i)?.[0] ?? '';
  const body = `
    <article class="post">
      <nav aria-label="현재 위치"><ol class="breadcrumb"><li><a href="../index.html">홈</a> ›</li><li><a href="../news.html">소식</a> ›</li><li aria-current="page">${escape(post.title)}</li></ol></nav>
      <header class="post-header">${meta(post)}<h1>${escape(post.title)}</h1><p class="post-summary">${escape(post.summary)}</p></header>
      ${post.image ? cover(post.image, '../') : ''}
      <div class="post-body">${markdown(post.body, '../')}</div>
      <div class="post-actions"><a href="../index.html">이사 준비 안내로 돌아가기</a>${quote}${phone}</div>
    </article>`;
  return documentPage({ ...post, prefix: '../', article, body });
}

function writeSitemap(stage, posts) {
  if (privateSite) return;
  const existing = path.join(root, 'sitemap.xml');
  const original = fs.existsSync(existing) ? fs.readFileSync(existing, 'utf8') : '';
  const target = path.join(stage, 'sitemap.xml');
  if (!publicUrl) {
    if (original) fs.writeFileSync(target, original);
    return;
  }
  const urls = ['', 'news.html', ...posts.map(post => post.route)].map(origin);
  if (original && !/<\/urlset\s*>/i.test(original)) throw new Error('The existing sitemap must use a urlset.');
  const additions = urls.filter(url => !original.includes(`<loc>${escape(url)}</loc>`)).map(url => `  <url><loc>${escape(url)}</loc></url>`).join('\n');
  const sitemap = original || '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';
  fs.writeFileSync(target, sitemap.replace(/<\/urlset\s*>/i, `${additions}\n</urlset>`));
}

function writeRss(stage, posts) {
  if (!publicUrl || privateSite) return;
  const items = posts.map(post => {
    const url = escape(origin(post.route));
    const date = new Date(post.day).toUTCString();
    const body = escape(markdown(post.body, origin('')));
    return `    <item>
      <title>${escape(post.title)}</title>
      <link>${url}</link>
      <guid>${url}</guid>
      <pubDate>${date}</pubDate>
      <description>${body}</description>
    </item>`;
  }).join('\n');
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>통인익스프레스 소식</title>
    <link>${escape(origin('news.html'))}</link>
    <description>통인익스프레스의 소식과 이사 준비 안내</description>
    <language>ko</language>
${items}
  </channel>
</rss>
`;
  fs.writeFileSync(path.join(stage, 'rss.xml'), rss);
}

function copyPublicDirectory(from, to, depth = 1) {
  for (const item of fs.readdirSync(from, { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue;
    const original = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (item.isDirectory()) copyPublicDirectory(original, target, depth + 1);
    if (!item.isFile()) continue;
    fs.mkdirSync(to, { recursive: true });
    if (/\.html?$/i.test(item.name)) {
      fs.writeFileSync(target, injectNews(fs.readFileSync(original, 'utf8'), `${'../'.repeat(depth)}news.html`));
    } else {
      fs.copyFileSync(original, target);
    }
  }
}

function hasPage(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).some(item =>
    !item.name.startsWith('.') && ((item.isFile() && /\.html?$/i.test(item.name)) || (item.isDirectory() && hasPage(path.join(directory, item.name)))));
}

function build() {
  const posts = readPosts().map(post => ({ ...post, image: imagePath(post) }));
  const work = fs.mkdtempSync(path.join(root, '.dist-build-'));
  const stage = path.join(work, 'next');
  const previous = path.join(work, 'previous');
  let preserveBackup = false;
  try {
    fs.mkdirSync(stage);
    for (const item of fs.readdirSync(root, { withFileTypes: true })) {
      const from = path.join(root, item.name);
      const to = path.join(stage, item.name);
      if (item.isDirectory()) {
        if (['images', 'assets', 'admin'].includes(item.name)) fs.cpSync(from, to, { recursive: true });
        else if (!item.name.startsWith('.') && !['dist', 'content', 'vendor', 'node_modules', 'posts'].includes(item.name) && hasPage(from)) copyPublicDirectory(from, to);
      }
      if (!item.isFile()) continue;
      if (item.name === 'news.html') throw new Error('news.html is reserved for generated content');
      if (/\.html?$/i.test(item.name)) fs.writeFileSync(to, injectNews(fs.readFileSync(from, 'utf8'), 'news.html'));
      else if (item.name !== 'build_site.js' && /\.(?:css|js|ico|svg|webmanifest)$/i.test(item.name)) fs.copyFileSync(from, to);
    }
    const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8').trimEnd();
    fs.writeFileSync(path.join(stage, 'robots.txt'), `${privateSite ? 'User-agent: *\nDisallow: /' : robots}${publicUrl && !privateSite ? `\nSitemap: ${origin('sitemap.xml')}` : ''}\n`);
    fs.mkdirSync(path.join(stage, 'posts'));
    fs.writeFileSync(path.join(stage, 'news.html'), newsPage(posts));
    for (const post of posts) fs.writeFileSync(path.join(stage, 'posts', post.file), detailPage(post));
    writeSitemap(stage, posts);
    writeRss(stage, posts);

    if (fs.existsSync(output)) fs.renameSync(output, previous);
    try {
      fs.renameSync(stage, output);
    } catch (error) {
      if (fs.existsSync(previous)) {
        preserveBackup = true;
        fs.renameSync(previous, output);
        preserveBackup = false;
      }
      throw error;
    }
    console.log(`Built dist/news.html and ${posts.length} public post(s).`);
  } finally {
    if (!preserveBackup && path.dirname(work) === root && path.basename(work).startsWith('.dist-build-')) {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
}

build();
