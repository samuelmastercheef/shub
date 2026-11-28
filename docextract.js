// Đọc chữ từ tài liệu để nạp vào Tệp của dự án (không cần thư viện ngoài):
// - Word .docx, PowerPoint .pptx, OpenDocument .odt: giải nén zip bằng zlib, lấy chữ từ XML, giữ tiêu đề / đoạn / gạch đầu dòng / bảng.
// - Trang web: tải HTML (chặn địa chỉ nội bộ), bỏ script/menu/chân trang, giữ tiêu đề và danh sách.
// PDF được đọc ở trình duyệt bằng pdf.js (đánh dấu [Trang n]) rồi gửi chữ lên.
const zlib = require('zlib');
const dns = require('dns').promises;
const net = require('net');

/** Đọc danh mục zip (central directory) → Map tên → { method, size, offset }. */
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Không phải tệp zip/Office hợp lệ');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    out.set(buf.toString('utf8', p + 46, p + 46 + nl), { method, csize, usize, off });
    p += 46 + nl + el + cl;
  }
  return out;
}
function zipRead(buf, e, max = 50e6) {
  if (!e) return null;
  if (e.usize > max) throw new Error('Tệp trong zip quá lớn');
  const nl = buf.readUInt16LE(e.off + 26), el = buf.readUInt16LE(e.off + 28);
  const data = buf.subarray(e.off + 30 + nl + el, e.off + 30 + nl + el + e.csize);
  return (e.method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: max + 10e6 }) : data).toString('utf8');
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
const tidy = (s) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Word: mỗi <w:p> một dòng; kiểu Heading/Title → "#", danh sách → "-", ô bảng cách nhau " | ". */
function docxText(xml) {
  const out = [];
  for (const m of xml.matchAll(/<w:(p|tbl)\b[\s\S]*?<\/w:\1>/g)) {
    if (m[1] === 'tbl') {
      for (const row of m[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) out.push(row[0].split(/<\/w:tc>/).map((c) => decode((c.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''))).filter((c) => c.trim()).join(' | '));
      continue;
    }
    const p = m[0];
    const text = decode(p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').match(/<w:t[^>]*>[^<]*<\/w:t>|\t|\n/g)?.map((t) => t.replace(/<[^>]+>/g, '')).join('') || '');
    if (!text.trim()) { out.push(''); continue; }
    const st = (/<w:pStyle w:val="([^"]+)"/.exec(p) || [])[1] || '';
    const h = /^(Heading|Title|Tieude|u)(\d?)/i.exec(st);
    if (h && /heading|title/i.test(st)) out.push('#'.repeat(Math.min(4, Number(h[2]) || 1)) + ' ' + text.trim());
    else if (/<w:numPr\b/.test(p)) out.push('- ' + text.trim());
    else out.push(text);
  }
  return tidy(out.join('\n'));
}
function pptxText(buf, entries) {
  const slides = [...entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
  return tidy(slides.map((n, i) => `# Trang chiếu ${i + 1}\n` + (zipRead(buf, entries.get(n)).match(/<a:p\b[\s\S]*?<\/a:p>/g) || []).map((p) => decode((p.match(/<a:t>[^<]*<\/a:t>/g) || []).map((t) => t.slice(5, -6)).join(''))).filter(Boolean).join('\n')).join('\n\n'));
}
function odtText(xml) { return tidy(decode(xml.replace(/<text:h[^>]*>/g, '\n# ').replace(/<text:list-item>/g, '\n- ').replace(/<\/text:(p|h)>/g, '\n').replace(/<text:tab\/>/g, '\t').replace(/<[^>]+>/g, ''))); }

/** Tài liệu Office → chữ. name dùng để đoán loại. */
function officeText(name, buf) {
  const e = zipEntries(buf);
  if (/\.docx$/i.test(name) || e.has('word/document.xml')) return docxText(zipRead(buf, e.get('word/document.xml')) || '');
  if (/\.pptx$/i.test(name) || e.has('ppt/presentation.xml')) return pptxText(buf, e);
  if (/\.odt$/i.test(name) || e.has('content.xml')) return odtText(zipRead(buf, e.get('content.xml')) || '');
  throw new Error('Chưa đọc được loại tệp này (hỗ trợ .docx, .pptx, .odt, PDF, tệp chữ)');
}

/** HTML → chữ có cấu trúc (kiểu Readability rút gọn). */
function htmlText(html) {
  let s = String(html || '');
  const title = decode(((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(s) || [])[1] || '').trim()).slice(0, 120);
  const main = /<(main|article)\b[\s\S]*?<\/\1>/i.exec(s); if (main && main[0].length > 500) s = main[0];
  s = s.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<h([1-6])[^>]*>/gi, (m, n) => '\n\n' + '#'.repeat(Math.min(4, +n)) + ' ').replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<(br|hr)\s*\/?>/gi, '\n').replace(/<\/(p|div|section|tr|table|ul|ol|blockquote|pre)>/gi, '\n\n').replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  return { title, text: tidy(decode(s).replace(/[ \t\u00a0]+/g, ' ').replace(/\n /g, '\n')) };
}
const privateIp = (ip) => net.isIPv4(ip) ? /^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) : /^(::1?$|f[cd]|fe80|::ffff:(10|127|192\.168|169\.254)\.)/i.test(ip);
/** Tải trang web (https/http công khai, ≤ 3 MB, tối đa 3 lần chuyển hướng) → { title, text, url }. */
async function fetchPage(url, fetchImpl = fetch, hops = 0) {
  let u; try { u = new URL(String(url || '').trim()); } catch { throw new Error('Địa chỉ trang không hợp lệ'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Chỉ nhận địa chỉ http(s)');
  const addrs = net.isIP(u.hostname) ? [u.hostname] : (await dns.lookup(u.hostname, { all: true }).catch(() => { throw new Error('Không tìm thấy tên miền ' + u.hostname); })).map((a) => a.address);
  if (!addrs.length || addrs.some(privateIp)) throw new Error('Không nạp trang trong mạng nội bộ hay máy này');
  const r = await fetchImpl(u.href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Socin Studio)', accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' }, signal: AbortSignal.timeout(20000) });
  if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { if (hops >= 3) throw new Error('Trang chuyển hướng quá nhiều lần'); return fetchPage(new URL(r.headers.get('location'), u).href, fetchImpl, hops + 1); }
  if (!r.ok) throw new Error(`Trang trả lỗi ${r.status}`);
  const type = r.headers.get('content-type') || '';
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 3e6) throw new Error('Trang quá lớn (> 3 MB)');
  const body = buf.toString('utf8');
  if (/text\/plain|markdown/.test(type)) return { title: u.pathname.split('/').pop() || u.hostname, text: tidy(body), url: u.href };
  if (!/html|xml/.test(type) && type) throw new Error('Trang không phải HTML/chữ (' + type.split(';')[0] + ')');
  const h = htmlText(body);
  if (h.text.length < 80) throw new Error('Trang gần như không có chữ (có thể cần JavaScript để hiện nội dung)');
  return { ...h, title: h.title || u.hostname, url: u.href };
}

module.exports = { zipEntries, zipRead, docxText, officeText, htmlText, fetchPage, privateIp };
