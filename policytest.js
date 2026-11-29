// Test duyệt quyền theo từng lệnh (Socin Studio): Hỏi mỗi lần / Cho phép trong cuộc này / Luôn cho phép / Chặn.
// Lõi thuần (AICore.decide, cleanPolicies, cleanChats giữ grants) + máy chủ (/api/ai/policy, callTool chặn/tự duyệt). Không cần mạng.
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const A = require('./public/aicore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

const read = { name: 'hub_status', access: 'read' }, big = { name: 'vps_backup', access: 'files' }, paid = { name: 'gpu_image', access: 'paid' }, strict = { name: 'git_push', access: 'files', noAlways: true };

ok(A.decide(read, {}) === 'run' && A.decide(big, {}) === 'ask' && A.decide(paid, {}) === 'ask', 'mặc định: lệnh xem chạy luôn, lệnh lớn và tốn phí hỏi');
ok(A.decide(big, { vps_backup: 'always' }) === 'run' && A.decide(big, {}, ['vps_backup']) === 'run', 'luôn cho phép / cho phép trong cuộc này: chạy không hỏi');
ok(A.decide(paid, { gpu_image: 'always' }, ['gpu_image']) === 'ask' && A.decide(strict, { git_push: 'always' }, ['git_push']) === 'ask', 'lệnh tốn phí, lệnh noAlways: vẫn hỏi mỗi lần');
ok(A.decide(read, { hub_status: 'deny' }) === 'deny' && A.decide(big, { vps_backup: 'deny' }, ['vps_backup']) === 'deny' && A.decide(paid, { gpu_image: 'deny' }) === 'deny', 'chặn: thắng cả cho phép trong cuộc này, áp cho mọi loại lệnh');
ok(A.decide({ name: 'toString', access: 'files' }, {}) === 'ask', 'tên trùng thuộc tính Object không bị hiểu nhầm');
ok(A.canAlways(big) && !A.canAlways(paid) && !A.canAlways(strict) && !A.canAlways(read), 'canAlways chỉ cho lệnh lớn không tốn phí');
ok(JSON.stringify(A.cleanPolicies({ a: 'always', b: 'deny', c: 'ask', 'x y': 'deny', d: 'lol' })) === '{"a":"always","b":"deny"}' && JSON.stringify(A.cleanPolicies(null)) === '{}', 'cleanPolicies: chỉ giữ always/deny, tên hợp lệ');
const c = A.cleanChats([{ id: 'c', title: 't', messages: [], grants: ['vps_backup', 'vps_backup', 'bad name', 5] }])[0];
ok(JSON.stringify(c.grants) === '["vps_backup"]' && !('grants' in A.cleanChats([{ id: 'd', title: 't', messages: [] }])[0]), 'cleanChats giữ "cho phép trong cuộc này" của từng chat');

// ---- máy chủ ----
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubpol-')); const WS = path.join(T, 'ws'); fs.mkdirSync(WS, { recursive: true });
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let d = ''; req.on('data', (x) => (d += x)); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const fetchImpl = async (url) => { throw new Error('không mạng: ' + url); };
const ai = require('./socinai.js')({ WS, cfg: { port: 1 }, json, body, ROOT: __dirname, fetchImpl });

(async () => {
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); try { if (!(await ai(req, res, u))) { res.writeHead(404); res.end(); } } catch (e) { json(res, e.code || 500, { error: e.message }); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, o) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

  let r = await post('/api/ai/policy', { name: 'vps_backup', policy: 'always' });
  ok(r.ok && r.policies.vps_backup === 'always', 'đặt "Luôn cho phép" cho lệnh lớn');
  r = await post('/api/ai/policy', { name: 'hub_status', policy: 'deny' });
  ok(r.policies.hub_status === 'deny', 'đặt "Chặn"');
  const tools = await fetch(base + '/api/ai/tools').then((x) => x.json());
  ok(tools.policies.vps_backup === 'always' && tools.policies.hub_status === 'deny', '/api/ai/tools trả kèm chế độ duyệt');
  const lib = JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'library.json'), 'utf8'));
  ok(lib.toolPolicy.vps_backup === 'always', 'lưu lâu dài trong library.json của máy');

  const d1 = await ai.callTool('hub_status', {}, { confirmed: true, mode: 'full', via: 'mcp' });
  ok(d1.isError && /chặn/.test(d1.text), 'lệnh bị chặn: máy chủ từ chối kể cả qua cổng MCP');
  const d2 = await ai.callTool('vps_backup', { server: 's1' }, { confirmed: false, mode: 'edit' });
  ok(!/đồng ý trước/.test(d2.text), 'luôn cho phép: máy chủ không đòi xác nhận nữa');
  r = await post('/api/ai/policy', { name: 'vps_backup', policy: 'ask' });
  ok(!('vps_backup' in r.policies), 'đặt lại "Hỏi mỗi lần" thì xoá khỏi danh sách');
  const d3 = await ai.callTool('vps_backup', { server: 's1' }, { confirmed: false, mode: 'edit' });
  ok(d3.isError && /đồng ý trước/.test(d3.text), 'hỏi mỗi lần: chưa xác nhận thì không chạy');
  const bad = await post('/api/ai/policy', { name: 'x', policy: 'maybe' });
  ok(bad.status === 400, 'chế độ lạ bị từ chối');
  r = await post('/api/ai/policy', { reset: true });
  ok(r.ok && JSON.stringify(r.policies) === '{}', 'đặt lại tất cả');
  ok(typeof ai.policies === 'function', 'flow/agent đọc được chế độ duyệt qua ai.policies()');

  srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
