import { build } from 'vite';
import react from '@vitejs/plugin-react-swc';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.cwd();
const ssrOutDir = path.join(root, 'node_modules', '.prerender');
const buildDir = path.join(root, 'build');

await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [react()],
  define: {
    'process.env': {},
  },
  resolve: {
    alias: {
      '@': path.join(root, 'src'),
    },
  },
  build: {
    ssr: path.join(root, 'src', 'entry-server.tsx'),
    outDir: ssrOutDir,
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    rollupOptions: {
      output: {
        format: 'es',
        entryFileNames: 'entry-server.mjs',
      },
    },
  },
});

const entry = await import(pathToFileURL(path.join(ssrOutDir, 'entry-server.mjs')).href);
const template = await readFile(path.join(buildDir, 'index.html'), 'utf8');

const escapeAttr = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escapeText = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function replaceOnce(source, pattern, replacement, label) {
  if (!pattern.test(source)) throw new Error(`prerender: could not find ${label} in build/index.html`);
  return source.replace(pattern, () => replacement);
}

function buildPage(page) {
  let out = template;

  const marker = /<!--app-html-->[\s\S]*?<!--\/app-html-->/;
  out = replaceOnce(out, marker, page.html, '<!--app-html--> markers');

  out = replaceOnce(out, /<title>[\s\S]*?<\/title>/, `<title>${escapeText(page.title)}</title>`, '<title>');
  out = replaceOnce(
    out,
    /<meta name="description"[\s\S]*?content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escapeAttr(page.description)}" />`,
    'meta description'
  );
  out = replaceOnce(
    out,
    /<meta name="robots" content="[^"]*"\s*\/?>/,
    `<meta name="robots" content="${page.indexable ? 'index, follow' : 'noindex, follow'}" />`,
    'meta robots'
  );
  out = replaceOnce(
    out,
    /<link rel="canonical" href="[^"]*"\s*\/?>/,
    page.canonical ? `<link rel="canonical" href="${page.url}" />` : '',
    'canonical link'
  );
  out = replaceOnce(
    out,
    /<meta property="og:title" content="[^"]*"\s*\/?>/,
    `<meta property="og:title" content="${escapeAttr(page.title)}" />`,
    'og:title'
  );
  out = replaceOnce(
    out,
    /<meta property="og:description"[\s\S]*?content="[^"]*"\s*\/?>/,
    `<meta property="og:description" content="${escapeAttr(page.description)}" />`,
    'og:description'
  );
  out = replaceOnce(
    out,
    /<meta property="og:url" content="[^"]*"\s*\/?>/,
    `<meta property="og:url" content="${page.url}" />`,
    'og:url'
  );
  out = replaceOnce(
    out,
    /<meta name="twitter:title" content="[^"]*"\s*\/?>/,
    `<meta name="twitter:title" content="${escapeAttr(page.title)}" />`,
    'twitter:title'
  );
  out = replaceOnce(
    out,
    /<meta name="twitter:description"[\s\S]*?content="[^"]*"\s*\/?>/,
    `<meta name="twitter:description" content="${escapeAttr(page.description)}" />`,
    'twitter:description'
  );

  if (page.schemas && page.schemas.length > 0) {
    const ldScripts = page.schemas
      .map((schema) => {
        const json = JSON.stringify(schema).replace(/</g, '\\u003c');
        return `<script data-seo-jsonld="" type="application/ld+json">${json}</script>`;
      })
      .join('\n  ');
    out = replaceOnce(out, /<\/head>/, `  ${ldScripts}\n</head>`, '</head>');
  }

  return out;
}

const pages = entry.listRoutes().map((route) => entry.render(route));

for (const page of pages) {
  const file =
    page.path === '/'
      ? path.join(buildDir, 'index.html')
      : path.join(buildDir, `${page.path.replace(/^\/+/, '')}.html`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buildPage(page));
  console.log(`prerender: ${page.path.padEnd(32)} ${String(page.html.length).padStart(6)} chars`);
}

const notFoundPage = entry.renderNotFound();
await writeFile(path.join(buildDir, '404.html'), buildPage(notFoundPage));
console.log('prerender: /404 -> build/404.html');

const sitemap =
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  pages
    .map(
      (page) =>
        `  <url>\n    <loc>${page.url}</loc>\n    <lastmod>${page.lastmod}</lastmod>\n    <changefreq>${page.changefreq}</changefreq>\n    <priority>${page.priority}</priority>\n  </url>`
    )
    .join('\n') +
  `\n</urlset>\n`;
await writeFile(path.join(buildDir, 'sitemap.xml'), sitemap);
console.log(`prerender: sitemap.xml with ${pages.length} URLs`);

await rm(ssrOutDir, { recursive: true, force: true });
