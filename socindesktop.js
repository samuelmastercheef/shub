// Điều khiển ứng dụng máy tính: Socin Studio gọi agent-desktop (vercel-labs/agent-desktop, Apache-2.0) để đọc và thao tác
// ứng dụng trên máy (Finder, Excel, phần mềm kế toán...) qua cây trợ năng của hệ điều hành (macOS AX, Windows UI Automation,
// Linux AT-SPI). Không chụp màn hình, không có model bên trong: model của Studio (Claude điều phối hoặc Ollama) quyết định.
// - Tuỳ chọn, mặc định TẮT. Bật ở Plugin & kết nối → "Điều khiển ứng dụng máy tính". Lưu <workspace>/socin-studio/desktop.json.
// - Lệnh đọc (desktop_apps, desktop_windows, desktop_snapshot) chạy ngay. Mỗi lần bấm/gõ/phím/cuộn/mở app đều hỏi người dùng,
//   không có "Luôn cho phép" (access "files" + noAlways).
// - Chặn: Facebook/Messenger (theo kế hoạch "AI soạn, người bấm"), trình duyệt (việc web dùng tiện ích trình duyệt Socin với luật
//   riêng), trình quản lý mật khẩu, Keychain. Không gõ vào ô mật khẩu/OTP. Không gửi phím tắt nguy hiểm (không dùng --force).
// - Chỉ chạy trong Socin Studio (chat, luồng, Agent, Flow, Máy trạm): cổng MCP của S Hub cho AI bên ngoài không thấy các lệnh này.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const PKG = 'agent-desktop@1';
const SESSION = 'socin-studio';
const MAX_OUT = 2 * 1024 * 1024;
const REF = /^@[A-Za-z0-9_-]{1,40}:e\d{1,6}$/;
const APP = /^[\p{L}\p{N} ._()+&'-]{1,80}$/u;
const COMBO = /^[a-z0-9]+(\+[a-z0-9]+){0,4}$/i;
// Ứng dụng không cho điều khiển. Trình duyệt: dùng lệnh browser_* (tiện ích Socin có luật Facebook, mua bán, mật khẩu riêng).
const BLOCK_APPS = [
  { re: /facebook|messenger/i, why: 'Socin không tự bấm thay người trên Facebook/Messenger. Hãy soạn sẵn để người dùng tự đăng.' },
  { re: /chrome|chromium|edge|safari|firefox|brave|opera|vivaldi|\barc\b|c[oố]c ?c[oố]c|coccoc|zalo|tor browser/i, why: 'Trình duyệt và Zalo không điều khiển bằng lệnh này. Việc trên web dùng các lệnh browser_* (tiện ích Socin trên trình duyệt).' },
  { re: /1password|bitwarden|lastpass|keepass|dashlane|keychain|passwords|mật khẩu|enpass|proton pass/i, why: 'Không điều khiển trình quản lý mật khẩu.' },
];
const BLOCK_TITLE = /facebook|messenger/i;
const SECRET = /password|passcode|secure|mật khẩu|mat khau|otp|mã xác (thực|nhận)|pin\b|cvv|card number|số thẻ/i;

const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
const obj = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const DESC_LOOP = 'Cách dùng: desktop_snapshot lấy cây giao diện (mỗi phần tử có ref dạng @s8f3k2p9:e8), rồi bấm/gõ theo ref, rồi desktop_snapshot lại để kiểm tra. Ref chỉ dùng được với lần chụp gần nhất của ứng dụng đó; báo STALE_REF thì chụp lại.';

function blockedApp(name) { const n = String(name || ''); const b = BLOCK_APPS.find((x) => x.re.test(n)); return b ? b.why : ''; }

/** Duyệt cây snapshot: lấy ref → {role, name}, và tên cửa sổ/tài liệu để kiểm Facebook. */
function indexTree(tree) {
  const refs = new Map(); const titles = []; let n = 0;
  const walk = (node, d) => {
    if (!node || typeof node !== 'object' || d > 60 || ++n > 20000) return;
    if (Array.isArray(node)) { node.forEach((x) => walk(x, d + 1)); return; }
    const role = String(node.role || ''); const name = String(node.name || node.label || node.title || '');
    if (typeof node.ref_id === 'string') refs.set(node.ref_id, { role, name: name.slice(0, 120), value: String(node.description || node.placeholder || '').slice(0, 120) });
    if (/window|document|web|dialog|sheet|tab/i.test(role) && name) titles.push(name);
    for (const k of ['children', 'tree', 'nodes']) if (node[k]) walk(node[k], d + 1);
  };
  walk(tree, 0);
  return { refs, titles };
}

/** Tìm tệp chạy agent-desktop: đường người dùng đặt, bản cài riêng của Studio, rồi PATH và các chỗ cài phổ biến. */
function findBin({ dir, configured, env = process.env, platform = process.platform, arch = process.arch, exists = fs.existsSync }) {
  const win = platform === 'win32';
  const native = win ? `agent-desktop-win32-${arch === 'arm64' ? 'arm64' : 'x64'}.exe` : 'agent-desktop';
  const pkgBin = (root) => path.join(root, 'node_modules', 'agent-desktop', 'bin', native);
  const home = os.homedir();
  const c = [configured,
    pkgBin(path.join(dir, 'agent-desktop')),
    ...(win ? [pkgBin(path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'))] : []),
    ...String(env.PATH || '').split(path.delimiter).filter(Boolean).map((p) => path.join(p, win ? 'agent-desktop.exe' : 'agent-desktop')),
    ...(win ? [] : ['/opt/homebrew/bin/agent-desktop', '/usr/local/bin/agent-desktop', path.join(home, '.local', 'bin', 'agent-desktop'), path.join(home, '.npm-global', 'bin', 'agent-desktop')]),
  ].filter(Boolean);
  return c.find((p) => { try { return exists(p); } catch { return false; } }) || '';
}

module.exports = function socinDesktop({ WS, json, body, ai, runImpl, binPath, platform = process.platform }) {
  const DIR = path.join(WS, 'socin-studio');
  const F = path.join(DIR, 'desktop.json');
  const rj = () => { try { const j = JSON.parse(fs.readFileSync(F, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  const wj = (v) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(F, JSON.stringify(v), { mode: 0o600 }); try { fs.chmodSync(F, 0o600); } catch {} };
  const cfg = () => { const j = rj(); return { enabled: j.enabled === true, bin: typeof j.bin === 'string' ? j.bin : '' }; };
  const bin = () => binPath || findBin({ dir: DIR, configured: cfg().bin, platform });
  const log = [];
  const note = (e) => { log.unshift({ at: Date.now(), ...e }); log.length = Math.min(log.length, 30); };
  const snaps = new Map(); // snapshot_id → { app, titles, refs, at }
  let installing = null;

  /** Chạy một lệnh agent-desktop, trả phong bì JSON { ok, data, error }. Chữ cần gõ đi qua stdin, không nằm trong tham số. */
  const run = runImpl || ((args, { stdin, timeout = 45000 } = {}) => new Promise((resolve) => {
    const b = bin();
    if (!b) return resolve({ ok: false, error: { code: 'NOT_INSTALLED', message: 'Máy chưa cài agent-desktop. Cài ở Plugin & kết nối → Điều khiển ứng dụng máy tính.' } });
    let out = '', err = '', done = false;
    const p = spawn(b, [...args, '--session', SESSION], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const fin = (v) => { if (done) return; done = true; clearTimeout(t); resolve(v); };
    const t = setTimeout(() => { try { p.kill(); } catch {} fin({ ok: false, error: { code: 'TIMEOUT', message: `agent-desktop không trả lời sau ${Math.round(timeout / 1000)} giây` } }); }, timeout);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
    p.on('error', (e) => fin({ ok: false, error: { code: 'SPAWN', message: `Không chạy được agent-desktop (${e.code || e.message})` } }));
    p.on('close', () => { let j = null; try { j = JSON.parse(out.trim().split('\n').pop()); } catch {} fin(j && typeof j === 'object' ? j : { ok: false, error: { code: 'BAD_OUTPUT', message: (err.trim().split('\n').pop() || 'agent-desktop trả lời không đúng JSON').slice(0, 300) } }); });
    try { if (stdin != null) p.stdin.end(String(stdin)); else p.stdin.end(); } catch {}
  }));

  const errText = (r) => { const e = (r && r.error) || {}; return `${e.code ? e.code + ': ' : ''}${e.message || 'Lỗi agent-desktop'}${e.suggestion ? ' (' + String(e.suggestion).slice(0, 300) + ')' : ''}${e.disposition && e.disposition.retry === 'safe' ? ' [thử lại an toàn]' : ''}`; };
  const out = (r, keep = 12000) => (r && r.ok ? JSON.stringify(r.data ?? {}, null, 0).slice(0, keep) : null);
  const fail = (text) => ({ text, isError: true });

  /** Kiểm trước mọi lệnh: đã bật chưa, gọi từ đâu. */
  function gate(ctx) {
    if (!cfg().enabled) return 'Điều khiển ứng dụng máy tính đang tắt. Người dùng bật ở Plugin & kết nối → Điều khiển ứng dụng máy tính.';
    if (ctx && ctx.via && ctx.via !== 'chat') return 'Lệnh desktop_* chỉ chạy trong Socin Studio, không mở cho AI bên ngoài qua cổng MCP.';
    return '';
  }
  /** Ref phải đến từ một lần chụp trong Studio, của ứng dụng không bị chặn. */
  function refInfo(ref) {
    if (!REF.test(String(ref || ''))) return { error: 'Ref không hợp lệ: cần dạng @<snapshot_id>:eN lấy từ desktop_snapshot.' };
    const sid = String(ref).slice(1).split(':')[0];
    const s = snaps.get(sid);
    if (!s) return { error: 'Ref này không thuộc lần chụp nào của Socin Studio. Gọi desktop_snapshot trước rồi dùng ref của nó.' };
    const why = blockedApp(s.app) || (s.titles.some((x) => BLOCK_TITLE.test(x)) ? BLOCK_APPS[0].why : '');
    if (why) return { error: why };
    return { snap: s, el: s.refs.get(ref) || null };
  }
  async function act(name, args, opts, ctx, label) {
    const g = gate(ctx); if (g) return fail(g);
    const r = await run(args, opts);
    note({ tool: name, ok: !!(r && r.ok), text: label });
    if (!r || !r.ok) return fail(errText(r));
    return { text: `Đã ${label}.\n${out(r, 4000) || ''}\nChụp lại bằng desktop_snapshot để kiểm tra kết quả.` };
  }

  const TOOLS = [
    { name: 'desktop_status', title: 'Trạng thái điều khiển máy tính', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'desktop', gateway: false,
      description: 'Đã bật chưa, đã cài agent-desktop chưa, hệ điều hành, quyền Trợ năng (macOS cần cấp quyền Accessibility cho Socin Studio).',
      inputSchema: obj({}), async run(a, ctx) {
        if (ctx && ctx.via && ctx.via !== 'chat') return fail(gate(ctx));
        const st = await status(); return JSON.stringify(st).slice(0, 4000);
      } },
    { name: 'desktop_apps', title: 'Ứng dụng đang mở', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'desktop', gateway: false,
      description: 'Danh sách ứng dụng đang chạy trên máy người dùng (để chọn ứng dụng cần đọc/điều khiển). ' + DESC_LOOP,
      inputSchema: obj({}), async run(a, ctx) { const g = gate(ctx); if (g) return fail(g); const r = await run(['list-apps']); return r.ok ? out(r) : fail(errText(r)); } },
    { name: 'desktop_windows', title: 'Cửa sổ đang mở', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'desktop', gateway: false,
      description: 'Danh sách cửa sổ (có window_id) của một ứng dụng hoặc cả máy. Dùng window_id khi ứng dụng có nhiều cửa sổ (lỗi AMBIGUOUS_TARGET).',
      inputSchema: obj({ app: S('tên ứng dụng, bỏ trống = mọi ứng dụng') }),
      async run({ app } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        if (app && !APP.test(app)) return fail('Tên ứng dụng không hợp lệ.');
        const r = await run(['list-windows', ...(app ? ['--app', app] : [])]);
        if (!r.ok) return fail(errText(r));
        return out(r);
      } },
    { name: 'desktop_snapshot', title: 'Đọc giao diện ứng dụng', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'desktop', gateway: false,
      description: 'Đọc cây giao diện một ứng dụng trên máy (chỉ phần tử thao tác được, có ref để bấm/gõ). Ứng dụng dày đặc: skeleton=true trước, rồi root=<ref> để đi sâu một vùng. ' + DESC_LOOP,
      inputSchema: obj({ app: S('tên ứng dụng, ví dụ Finder, Microsoft Excel, Notepad'), window_id: S('id cửa sổ (từ desktop_windows), tuỳ chọn'), root: S('ref vùng cần đọc sâu, tuỳ chọn'), skeleton: { type: 'boolean', description: 'chỉ lấy khung tổng quát' } }, ['app']),
      async run({ app, window_id: wid, root, skeleton } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        if (!APP.test(String(app || ''))) return fail('Cần tên ứng dụng hợp lệ (xem desktop_apps).');
        const why = blockedApp(app); if (why) return fail(why);
        if (wid && !/^[\w:.-]{1,80}$/.test(String(wid))) return fail('window_id không hợp lệ.');
        if (root && !REF.test(String(root))) return fail('root phải là ref dạng @<snapshot_id>:eN.');
        const r = await run(['snapshot', '--app', app, '-i', '--compact', ...(wid ? ['--window-id', String(wid)] : []), ...(root ? ['--root', root] : []), ...(skeleton ? ['--skeleton'] : [])]);
        if (!r.ok) return fail(errText(r));
        const d = r.data || {};
        const ix = indexTree(d.tree || d);
        const appName = String(d.app || app);
        const w2 = blockedApp(appName) || (ix.titles.some((x) => BLOCK_TITLE.test(x)) ? BLOCK_APPS[0].why : '');
        if (w2) return fail(w2);
        if (d.snapshot_id) { snaps.set(String(d.snapshot_id), { app: appName, titles: ix.titles, refs: ix.refs, at: Date.now() }); while (snaps.size > 40) snaps.delete(snaps.keys().next().value); }
        note({ tool: 'desktop_snapshot', ok: true, text: `${appName} (${ix.refs.size} phần tử)` });
        const text = JSON.stringify(d);
        return text.length > 14000 ? text.slice(0, 14000) + '\n…(cắt bớt: dùng skeleton=true rồi root=<ref> để đọc từng vùng)' : text;
      } },
    { name: 'desktop_click', title: 'Bấm trong ứng dụng máy tính', access: 'files', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, noAlways: true, plugin: 'desktop', gateway: false,
      description: 'Bấm một phần tử theo ref (từ desktop_snapshot). Mỗi lần bấm đều hỏi người dùng. ' + DESC_LOOP,
      inputSchema: obj({ ref: S('ref, ví dụ @s8f3k2p9:e8'), kind: S('kiểu bấm', { enum: ['click', 'double-click', 'right-click'] }) }, ['ref']),
      async run({ ref, kind } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        const i = refInfo(ref); if (i.error) return fail(i.error);
        const k = ['double-click', 'right-click'].includes(kind) ? kind : 'click';
        return act('desktop_click', [k, ref], {}, ctx, `bấm "${(i.el && i.el.name) || ref}" trong ${i.snap.app}`);
      } },
    { name: 'desktop_type', title: 'Gõ chữ trong ứng dụng máy tính', access: 'files', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, noAlways: true, plugin: 'desktop', gateway: false,
      description: 'Gõ chữ vào ô theo ref (từ desktop_snapshot). Không gõ mật khẩu, OTP, số thẻ. Mỗi lần gõ đều hỏi người dùng.',
      inputSchema: obj({ ref: S('ref của ô nhập'), text: S('nội dung, tối đa 10.000 ký tự') }, ['ref', 'text']),
      async run({ ref, text } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        const i = refInfo(ref); if (i.error) return fail(i.error);
        if (i.el && SECRET.test(`${i.el.role} ${i.el.name} ${i.el.value}`)) return fail('Không gõ vào ô mật khẩu, OTP hay số thẻ. Nhờ người dùng tự nhập.');
        const t = String(text ?? ''); if (!t) return fail('Thiếu nội dung cần gõ.');
        if (Buffer.byteLength(t) > 10000) return fail('Nội dung quá dài (tối đa 10.000 byte mỗi lần).');
        return act('desktop_type', ['type', ref, '--stdin'], { stdin: t }, ctx, `gõ ${t.length} ký tự vào "${(i.el && i.el.name) || ref}" trong ${i.snap.app}`);
      } },
    { name: 'desktop_press', title: 'Nhấn phím trong ứng dụng máy tính', access: 'files', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, noAlways: true, plugin: 'desktop', gateway: false,
      description: 'Nhấn phím hoặc tổ hợp phím (return, escape, tab, cmd+s, ctrl+c...) gửi cho một ứng dụng. Phím tắt nguy hiểm bị từ chối. Mỗi lần đều hỏi người dùng.',
      inputSchema: obj({ app: S('tên ứng dụng nhận phím'), combo: S('ví dụ return, cmd+s, ctrl+shift+tab') }, ['app', 'combo']),
      async run({ app, combo } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        if (!APP.test(String(app || ''))) return fail('Cần tên ứng dụng hợp lệ.');
        const why = blockedApp(app); if (why) return fail(why);
        if (!COMBO.test(String(combo || ''))) return fail('Tổ hợp phím không hợp lệ (ví dụ return, cmd+s).');
        return act('desktop_press', ['press', String(combo).toLowerCase(), '--app', app], {}, ctx, `nhấn ${combo} trong ${app}`);
      } },
    { name: 'desktop_scroll', title: 'Cuộn trong ứng dụng máy tính', access: 'files', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, noAlways: true, plugin: 'desktop', gateway: false,
      description: 'Cuộn một vùng theo ref (từ desktop_snapshot).',
      inputSchema: obj({ ref: S('ref vùng cuộn'), direction: S('hướng', { enum: ['up', 'down', 'left', 'right'] }), amount: { type: 'number', description: 'số nấc, mặc định 3' } }, ['ref']),
      async run({ ref, direction, amount } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        const i = refInfo(ref); if (i.error) return fail(i.error);
        const dir = ['up', 'down', 'left', 'right'].includes(direction) ? direction : 'down';
        const n = Math.max(1, Math.min(20, Math.round(Number(amount) || 3)));
        return act('desktop_scroll', ['scroll', ref, '--direction', dir, '--amount', String(n)], {}, ctx, `cuộn ${dir} ${n} nấc trong ${i.snap.app}`);
      } },
    { name: 'desktop_launch', title: 'Mở ứng dụng trên máy', access: 'files', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, noAlways: true, plugin: 'desktop', gateway: false,
      description: 'Mở (hoặc chuyển sang) một ứng dụng trên máy theo tên, chờ có cửa sổ. Mỗi lần đều hỏi người dùng.',
      inputSchema: obj({ app: S('tên ứng dụng, ví dụ Calculator, Microsoft Excel') }, ['app']),
      async run({ app } = {}, ctx) {
        const g = gate(ctx); if (g) return fail(g);
        if (!APP.test(String(app || ''))) return fail('Cần tên ứng dụng hợp lệ.');
        const why = blockedApp(app); if (why) return fail(why);
        return act('desktop_launch', ['launch', app, '--activate'], { timeout: 40000 }, ctx, `mở ${app}`);
      } },
  ];

  async function status() {
    const c = cfg(); const b = bin();
    const st = { enabled: c.enabled, installed: !!b, bin: b, platform, installing: !!installing, log: log.slice(0, 15) };
    if (b) {
      const r = await run(['status'], { timeout: 15000 });
      if (r && r.ok && r.data) { st.version = r.data.version || ''; st.permissions = r.data.permissions || null; st.surfaces = r.data.supported_surfaces || []; }
      else st.error = errText(r);
    }
    return st;
  }
  function install() {
    if (installing) return installing;
    const prefix = path.join(DIR, 'agent-desktop');
    fs.mkdirSync(prefix, { recursive: true });
    installing = new Promise((resolve) => {
      let o = '';
      const p = spawn(platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--prefix', prefix, '--no-audit', '--no-fund', PKG], { shell: platform === 'win32', windowsHide: true, env: { ...process.env, PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(path.delimiter) } });
      p.stdout.on('data', (d) => { o = (o + d).slice(-1500); }); p.stderr.on('data', (d) => { o = (o + d).slice(-1500); });
      p.on('error', (e) => resolve({ ok: false, error: `Không chạy được npm (${e.code || e.message}). Cài Node.js hoặc chạy tay: npm install -g agent-desktop` }));
      p.on('close', (code) => resolve(code === 0 && bin() ? { ok: true } : { ok: false, error: `Cài chưa được (mã ${code}). ${o.trim().split('\n').slice(-3).join(' ')}` }));
    }).finally(() => { installing = null; });
    return installing;
  }

  for (const t of TOOLS) t.when = () => cfg().enabled; // tắt thì model không thấy lệnh
  ai.register(TOOLS);

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/desktop/')) return false;
    const r = u.pathname.slice(13); const post = req.method === 'POST';
    try {
      if (r === 'status' && !post) return json(res, 200, await status()), true;
      if (r === 'toggle' && post) { const b = await body(req); wj({ ...rj(), enabled: b.enabled === true }); note({ tool: b.enabled === true ? 'bật' : 'tắt', ok: true, text: 'Điều khiển ứng dụng máy tính' }); return json(res, 200, await status()), true; }
      if (r === 'install' && post) { const x = await install(); return json(res, x.ok ? 200 : 400, x.ok ? await status() : { error: x.error }), true; }
      if (r === 'permissions' && post) { const x = await run(['permissions', ...(platform === 'darwin' ? ['--guide'] : [])], { timeout: 20000 }); return json(res, 200, { ok: !!x.ok, permissions: x.ok ? x.data : null, error: x.ok ? '' : errText(x) }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, 400, { error: String(e.message || e) }), true; }
  };
  handler.tools = TOOLS; handler.status = status; handler.snaps = snaps;
  return handler;
};
module.exports.findBin = findBin;
module.exports.blockedApp = blockedApp;
module.exports.indexTree = indexTree;
