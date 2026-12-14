import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const START_PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '127.0.0.1';
const NO_OPEN = process.env.NO_OPEN === '1' || process.argv.includes('--no-open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const filePath = path.normalize(path.join(ROOT, pathname));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(filePath).pipe(res);
    });
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error');
  }
});

function openBrowser(url) {
  if (NO_OPEN) return;
  try {
    if (process.platform === 'win32') {
      // "start" via cmd is the most reliable way to hand a URL to the default browser on Windows.
      const child = spawn('cmd', ['/c', 'start', '', url], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
      child.on('error', () => {
        try {
          const fallback = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
            stdio: 'ignore',
            detached: true,
          });
          fallback.on('error', () => {});
          fallback.unref();
        } catch (err) {
          /* the link printed above still works */
        }
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    }
  } catch (err) {
    /* the link below still works */
  }
}

let port = START_PORT;
let attempts = 0;

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE' && attempts < 12) {
    attempts++;
    port++;
    setTimeout(() => server.listen(port, HOST), 60);
  } else {
    console.error('\n  Could not start the local server:', err.message, '\n');
    process.exit(1);
  }
});

server.on('listening', () => {
  const url = `http://${HOST}:${port}/`;
  console.log('\n  ──  追风小熊 · Bear & Breeze  ──\n');
  console.log(`  Ride here:  ${url}\n`);
  console.log('  If your browser does not open automatically, copy the address above into it.');
  console.log('  如果没有自动打开浏览器，请把上面的地址复制到浏览器里。\n');
  console.log('  Keep this window open while playing. Press Ctrl+C to stop the server.');
  console.log('  游玩时请保持这个窗口开着，按 Ctrl+C 或关闭窗口即可停止。\n');
  openBrowser(url);
});

server.listen(port, HOST);
