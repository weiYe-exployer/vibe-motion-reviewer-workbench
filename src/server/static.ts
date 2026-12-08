import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeRequestPath,
  resolveSafePath,
  stripLeadingSlash,
  type PathCheck,
} from '../shared/path-safety.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
};

export function mimeOf(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * 路径穿越防护：交给共享的 `resolveSafePath`（解码一次、拒绝 NUL/反斜杠/绝对路径/
 * `..`、realpath 挡符号链接）。
 *
 * 返回 null 表示拒绝。`urlPath` 可以带前导 `/`（HTTP 常态），这里先剥掉**单个**；
 * 剥完仍以 `/` 开头（如 `//etc/passwd`）则按绝对路径拒绝。
 */
export function safeJoin(root: string, urlPath: string): string | null {
  const cleaned = stripLeadingSlash(urlPath.split('?')[0] ?? '');
  const check: PathCheck = resolveSafePath(root, cleaned);
  if (!check.allowed) return null;
  return check.resolved;
}

/** 在若干候选根目录里找第一个存在的文件。 */
export function findFile(roots: string[], urlPath: string): string | null {
  for (const root of roots) {
    const p = safeJoin(root, urlPath);
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

/** 供上层区分「路径非法」与「文件不存在」。 */
export function classifyPath(urlPath: string): {ok: true} | {ok: false; reason: string} {
  const normalized = normalizeRequestPath(stripLeadingSlash(urlPath.split('?')[0] ?? ''));
  return normalized.ok ? {ok: true} : {ok: false, reason: normalized.reason};
}

/** 支持 Range 请求（视频/音频 seek 需要）。 */
export function sendFile(
  req: import('node:http').IncomingMessage,
  res: import('node:http').ServerResponse,
  file: string,
  opts: {cacheControl?: string} = {},
): void {
  const stat = fs.statSync(file);
  const total = stat.size;
  const type = mimeOf(file);
  const range = req.headers.range;
  const cacheControl = opts.cacheControl ?? 'no-cache';

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (start > end || start >= total) {
        res.writeHead(416, {'Content-Range': `bytes */${total}`});
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': cacheControl,
      });
      fs.createReadStream(file, {start, end}).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(file).pipe(res);
}
