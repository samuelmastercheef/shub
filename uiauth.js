// Mã giao diện (ui-key): chỉ giao diện Studio mở từ app desktop hoặc start.command mới được quản lý
// cổng MCP và máy chủ MCP. Chương trình khác trên máy (kể cả AI đang nối qua cổng MCP) gọi thẳng 127.0.0.1:4777
// không có mã này nên không tự nâng quyền cổng, không đọc được mã khoá cổng, không tự thêm máy chủ MCP (lệnh chạy trên máy).
// Mã lưu ở <workspace>/socin-studio/ui-key (mode 600), trình duyệt giữ trong cookie HttpOnly, SameSite=Strict.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COOKIE = 'socin_ui';
const HEADER = 'x-socin-ui';
const MAX_AGE = 365 * 24 * 3600;

/** Đường cần mã giao diện. GET cổng MCP cũng cần vì trả về mã khoá cổng. */
function protectedPath(pathname, method) {
  const p = String(pathname || '');
  if (p === '/api/ai/gateway' || p.startsWith('/api/ai/gateway/')) return true;
  if (String(method || 'GET').toUpperCase() !== 'GET' && ['/api/ai/mcp/servers', '/api/ai/mcp/toggle', '/api/ai/mcp/remove'].includes(p)) return true;
  return false;
}

function keyFile(dir) { return path.join(dir, 'ui-key'); }

/** Đọc mã, chưa có thì tạo mới (32 byte ngẫu nhiên, mode 600). */
function loadKey(dir) {
  const f = keyFile(dir);
  try { const k = fs.readFileSync(f, 'utf8').trim(); if (/^[A-Za-z0-9_-]{32,}$/.test(k)) { try { fs.chmodSync(f, 0o600); } catch {} return k; } } catch {}
  fs.mkdirSync(dir, { recursive: true });
  const k = crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(f, k + '\n', { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  return k;
}

function cookieOf(header) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}

function same(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Yêu cầu có mã đúng (cookie của giao diện hoặc header x-socin-ui) không. */
function authorized(headers, key) {
  const h = headers || {};
  return same(cookieOf(h.cookie), key) || same(h[HEADER], key);
}

function setCookie(key) { return `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE}`; }

/** Mở trang bằng ?k=<mã>: đúng mã thì trả về đường dẫn sạch (bỏ k) để chuyển hướng kèm cookie; sai hoặc không có thì null. */
function fromLaunchUrl(u, key) {
  if (!u || !u.searchParams || !u.searchParams.has('k') || u.pathname.startsWith('/api/') || u.pathname === '/mcp') return null;
  if (!same(u.searchParams.get('k'), key)) return null;
  const q = new URLSearchParams(u.searchParams); q.delete('k');
  const s = q.toString();
  return u.pathname + (s ? '?' + s : '');
}

const NEED = 'Cần mở Socin Studio bằng app desktop hoặc start.command (có mã giao diện) mới quản lý được cổng MCP và máy chủ MCP.';

module.exports = { COOKIE, HEADER, protectedPath, keyFile, loadKey, cookieOf, authorized, setCookie, fromLaunchUrl, NEED };

// Dòng lệnh cho start.command / start-windows.cmd: `node uiauth.js url <cổng>` in địa chỉ mở giao diện kèm mã (chưa có mã thì in địa chỉ thường).
if (require.main === module && process.argv[2] === 'url') {
  const os = require('os');
  const port = Number(process.argv[3]) || 4777;
  let ws = '~/TestHubWorkspace';
  try { ws = JSON.parse(fs.readFileSync(process.env.SHUB_CONFIG || path.join(__dirname, 'config.json'), 'utf8')).workspace || ws; } catch {}
  ws = ws.replace(/^~(?=$|[\/\\])/, os.homedir());
  let k = ''; try { k = fs.readFileSync(keyFile(path.join(ws, 'socin-studio')), 'utf8').trim(); } catch {}
  process.stdout.write(`http://127.0.0.1:${port}/${/^[A-Za-z0-9_-]{32,}$/.test(k) ? '?k=' + k : ''}`);
}
