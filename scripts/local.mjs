import { createServer } from 'node:http';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { handleApi } from '../lib/wall/service.js';
import { localData } from './local-data.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const assets = await realpath(join(root, 'public'));
const state = join(root, '.husky-wall');
const mode = process.argv[2];

if (mode !== '--serve') {
  await mkdir(state, { recursive: true, mode: 0o700 });
  await build({
    absWorkingDir: root,
    entryPoints: ['scripts/local-page.jsx'],
    outfile: join(state, 'page.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    jsx: 'automatic',
    external: ['react', 'react-dom'],
    alias: { '@/lib': './lib' },
    // The page only reads the optional donation link. Ignore deployment secrets.
    plugins: [{
      name: 'local-env',
      setup(build) {
        build.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'local' }));
        build.onLoad({ filter: /.*/, namespace: 'local' }, () => ({ contents: 'export const env = {};' }));
      },
    }],
  });
  console.log('Built the local wall page in .husky-wall/');
}
if (mode === '--build') process.exit(0);

const { renderPage } = await import('../.husky-wall/page.mjs');
const env = localData(join(state, 'wall.sqlite'));
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8', '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
};

async function asset(pathname) {
  let path;
  try { path = decodeURIComponent(pathname); }
  catch { return new Response('Invalid path', { status: 400 }); }
  const type = types[extname(path)];
  if (type && !path.includes('\0') && !path.split(/[\\/]/).some(part => part.startsWith('.'))) {
    const file = await realpath(join(assets, path)).catch(() => null);
    if (file?.startsWith(assets + sep)) {
      return new Response(await readFile(file), { headers: { 'Content-Type': type } });
    }
  }
  return new Response('Not found', { status: 404 });
}

async function route(req) {
  const host = req.headers.host;
  const port = req.socket.localPort;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return new Response('Local access only', { status: 403 });
  }
  const origin = 'http://' + host;
  if ((req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site') {
    return new Response('Local access only', { status: 403 });
  }
  const url = new URL(req.url, origin);
  if (url.origin !== origin) return new Response('Invalid URL', { status: 400 });
  const read = req.method === 'GET' || req.method === 'HEAD';
  if (url.pathname.startsWith('/api/') && (req.method === 'POST' || req.method === 'GET')) {
    const request = new Request(url, {
      method: req.method, headers: req.headers,
      ...(read ? {} : { body: req, duplex: 'half' }),
    });
    return handleApi(request, env, new Date(), async (_, message) => {
      const value = message.type === 'team-invite'
        ? origin + '/?' + new URL(message.url).searchParams
        : message.code;
      console.log(`[local mail] ${message.email}  ${value}`);
    });
  }
  if (!read) return new Response('Method not allowed', { status: 405 });
  if (url.pathname === '/') {
    return new Response(await renderPage(url.searchParams), { headers: { 'Content-Type': types['.html'] } });
  }
  if (url.pathname === '/_local.css') {
    return new Response(await readFile(join(state, 'page.css')), { headers: { 'Content-Type': types['.css'] } });
  }
  return asset(url.pathname);
}

const server = createServer(async (req, res) => {
  try {
    const response = await route(req);
    const headers = Object.fromEntries(response.headers);
    if (response.headers.has('set-cookie')) headers['set-cookie'] = response.headers.getSetCookie();
    res.writeHead(response.status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
    if (!response.body || req.method === 'HEAD') return res.end();
    await pipeline(response.body, res);
  } catch (error) {
    if (res.destroyed) return;
    console.error(error);
    if (res.headersSent) return res.destroy();
    res.writeHead(500).end('Local server error');
  }
});

server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`Husky Wall runs locally at http://127.0.0.1:${server.address().port}/`);
  console.log('Sign-in codes and invitations appear here. No email is sent.');
});
