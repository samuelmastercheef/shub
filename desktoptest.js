// Test Điều khiển ứng dụng máy tính (socindesktop.js): mặc định tắt và ẩn lệnh, bật/tắt, chặn Facebook/trình duyệt/mật khẩu,
// ref phải từ lần chụp của Studio, chữ gõ đi qua stdin, mỗi thao tác cần đồng ý (không "Luôn cho phép"), cổng MCP không thấy lệnh.
// Không cần agent-desktop thật (giả lập lệnh); nếu có AGENT_DESKTOP_BIN thì thử thêm "status" với bản thật.
const fs = require('fs'); const os = require('os'); const path = require('path');
const socinAi = require('./socinai.js');
const socinDesktop = require('./socindesktop.js');
const AI = require('./public/aicore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
const json = (res, code, v) => { res.code = code; res.body = v; };
const call = async (h, method, p, data) => { const res = {}; const req = { method, headers: {} }; const handled = await h(req, res, new URL('http://x' + p), data); return { handled, ...res }; };

(async () => {
  // ---------- hàm thuần ----------
  const D = socinDesktop;
  ok(D.blockedApp('Facebook') && D.blockedApp('Messenger') && D.blockedApp('Google Chrome') && D.blockedApp('Microsoft Edge') && D.blockedApp('Safari') && D.blockedApp('Cốc Cốc') && D.blockedApp('1Password 8') && D.blockedApp('Keychain Access'), 'chặn Facebook, trình duyệt, trình quản lý mật khẩu');
  ok(!D.blockedApp('Finder') && !D.blockedApp('Microsoft Excel') && !D.blockedApp('Notepad') && !D.blockedApp('MISA SME'), 'không chặn ứng dụng thường');
  const ix = D.indexTree({ role: 'window', name: 'Doanh thu.xlsx', children: [{ role: 'button', name: 'Lưu', ref_id: '@s1:e1' }, { role: 'group', children: [{ role: 'secure text field', name: 'Mật khẩu', ref_id: '@s1:e2' }] }] });
  ok(ix.refs.size === 2 && ix.refs.get('@s1:e2').role === 'secure text field' && ix.titles[0] === 'Doanh thu.xlsx', 'đọc ref và tên cửa sổ từ cây');
  const exists = (p) => p === path.join('/W', 'socin-studio', 'agent-desktop', 'node_modules', 'agent-desktop', 'bin', 'agent-desktop');
  ok(D.findBin({ dir: path.join('/W', 'socin-studio'), env: { PATH: '/usr/bin' }, platform: 'darwin', exists }).endsWith(path.join('agent-desktop', 'bin', 'agent-desktop')), 'tìm bản cài riêng của Studio');
  ok(D.findBin({ dir: 'C:/W', env: { PATH: '', APPDATA: 'C:/A' }, platform: 'win32', arch: 'x64', exists: (p) => p.endsWith('agent-desktop-win32-x64.exe') }).endsWith('agent-desktop-win32-x64.exe'), 'Windows: chạy thẳng tệp .exe (không qua cmd)');

  // ---------- module với Studio thật, agent-desktop giả lập ----------
  const ai = socinAi({ WS, cfg: { port: 1 }, json, body: async () => ({}), ROOT: __dirname });
  const calls = [];
  const runImpl = async (args, opts = {}) => {
    calls.push({ args, stdin: opts.stdin });
    const cmd = args[0];
    if (cmd === 'status') return { ok: true, data: { version: '1.3.1', permissions: { accessibility: { state: 'granted' } } } };
    if (cmd === 'list-apps') return { ok: true, data: { apps: [{ name: 'Finder' }, { name: 'Microsoft Excel' }] } };
    if (cmd === 'snapshot') {
      const app = args[args.indexOf('--app') + 1];
      if (app === 'Notes') return { ok: true, data: { app: 'Notes', snapshot_id: 'sfb', tree: { role: 'window', name: 'Facebook - Messenger', children: [{ role: 'button', name: 'Gửi', ref_id: '@sfb:e1' }] } } };
      return { ok: true, data: { app, snapshot_id: 's8f3k2p9', ref_count: 3, tree: { role: 'window', name: 'Downloads', children: [{ role: 'treeitem', name: 'Documents', ref_id: '@s8f3k2p9:e8', available_actions: ['Click'] }, { role: 'text field', name: 'Tìm kiếm', ref_id: '@s8f3k2p9:e9' }, { role: 'secure text field', name: 'Password', ref_id: '@s8f3k2p9:e10' }] } } };
    }
    if (['click', 'type', 'press', 'scroll', 'launch', 'double-click'].includes(cmd)) return { ok: true, data: { action: cmd } };
    return { ok: false, error: { code: 'X', message: 'không hỗ trợ' } };
  };
  const h = socinDesktop({ WS, json, body: async (req) => req._body || {}, ai, runImpl, binPath: '/fake/agent-desktop', platform: 'darwin' });
  const names = async () => (await ai.allTools(true)).map((t) => t.name);

  ok(!(await names()).some((n) => n.startsWith('desktop_')), 'mặc định tắt: model không thấy lệnh desktop_*');
  const off = await ai.callTool('desktop_apps', {}, { mode: 'edit' });
  ok(off.isError && /đang tắt/.test(off.text), 'gọi khi tắt bị từ chối, báo chỗ bật');

  const st = await call(h, 'GET', '/api/desktop/status');
  ok(st.handled && st.body.enabled === false && st.body.platform === 'darwin', 'trạng thái: đang tắt');
  const tg = { method: 'POST', headers: {}, _body: { enabled: true } }; const tres = {};
  await h(tg, tres, new URL('http://x/api/desktop/toggle'));
  ok(tres.body.enabled === true && tres.body.permissions.accessibility.state === 'granted', 'bật được, đọc quyền Trợ năng');
  ok((fs.statSync(path.join(WS, 'socin-studio', 'desktop.json')).mode & 0o777) === 0o600, 'desktop.json mode 600');

  const all = await ai.allTools(true);
  const dn = all.filter((t) => t.name.startsWith('desktop_'));
  ok(dn.length === 9, 'bật: có 9 lệnh desktop_*');
  ok(dn.filter((t) => t.access === 'read').map((t) => t.name).sort().join() === 'desktop_apps,desktop_snapshot,desktop_status,desktop_windows', 'lệnh đọc chạy ngay');
  ok(dn.filter((t) => t.access !== 'read').every((t) => t.access === 'files' && t.noAlways === true && AI.needsAsk(t.access)), 'mọi thao tác đều hỏi, không có "Luôn cho phép"');

  // cổng MCP cho AI bên ngoài
  fs.writeFileSync(path.join(WS, 'socin-studio', 'mcp.json'), JSON.stringify({ enabled: true, token: 'x'.repeat(30), mode: 'full' }));
  const tl = await ai.rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  ok(!tl.result.tools.some((t) => t.name.startsWith('desktop_')), 'cổng MCP S Hub không liệt kê desktop_*');
  const tc = await ai.rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'desktop_launch', arguments: { app: 'Calculator' } } });
  ok(tc.result.isError && !calls.some((c) => c.args[0] === 'launch'), 'cổng MCP gọi desktop_launch bị từ chối, không chạy');
  ok((await ai.callTool('desktop_apps', {}, { via: 'mcp', mode: 'full', confirmed: true })).isError, 'gọi từ ngoài Studio bị từ chối');

  // đọc
  const apps = await ai.callTool('desktop_apps', {}, { mode: 'read' });
  ok(!apps.isError && /Microsoft Excel/.test(apps.text), 'đọc danh sách ứng dụng (quyền Chỉ xem vẫn được)');
  ok((await ai.callTool('desktop_snapshot', { app: 'Google Chrome' }, { mode: 'edit' })).isError && !calls.some((c) => c.args.includes('Google Chrome')), 'không đọc trình duyệt, không gọi agent-desktop');
  const fb = await ai.callTool('desktop_snapshot', { app: 'Notes' }, { mode: 'edit' });
  ok(fb.isError && /Facebook/.test(fb.text), 'cửa sổ có Facebook/Messenger bị chặn sau khi chụp');
  const sn = await ai.callTool('desktop_snapshot', { app: 'Finder' }, { mode: 'edit' });
  ok(!sn.isError && sn.text.includes('@s8f3k2p9:e8'), 'chụp giao diện Finder có ref');
  const last = calls[calls.length - 1].args;
  ok(last.join(' ') === 'snapshot --app Finder -i --compact', 'snapshot chỉ phần tử thao tác được, gọn');
  ok((await ai.callTool('desktop_snapshot', { app: 'Finder; rm -rf ~' }, { mode: 'edit' })).isError, 'tên ứng dụng lạ bị từ chối');

  // thao tác
  ok(/đồng ý/.test((await ai.callTool('desktop_click', { ref: '@s8f3k2p9:e8' }, { mode: 'edit' })).text), 'bấm khi chưa đồng ý bị từ chối');
  const ck = await ai.callTool('desktop_click', { ref: '@s8f3k2p9:e8' }, { mode: 'edit', confirmed: true });
  ok(!ck.isError && /Documents/.test(ck.text) && calls[calls.length - 1].args.join(' ') === 'click @s8f3k2p9:e8', 'bấm theo ref sau khi đồng ý');
  ok((await ai.callTool('desktop_click', { ref: '@s8f3k2p9:e8' }, { mode: 'read', confirmed: true })).isError, 'quyền Chỉ xem không bấm được');
  ok(/thuộc lần chụp/.test((await ai.callTool('desktop_click', { ref: '@zzz:e1' }, { mode: 'edit', confirmed: true })).text), 'ref không do Studio chụp bị từ chối');
  ok((await ai.callTool('desktop_click', { ref: '@sfb:e1' }, { mode: 'edit', confirmed: true })).isError, 'không bấm được ref trong cửa sổ Facebook');
  ok((await ai.callTool('desktop_click', { ref: 'e8' }, { mode: 'edit', confirmed: true })).isError, 'ref sai dạng bị từ chối');
  const ty = await ai.callTool('desktop_type', { ref: '@s8f3k2p9:e9', text: 'báo cáo; $(whoami)' }, { mode: 'edit', confirmed: true });
  const tcall = calls[calls.length - 1];
  ok(!ty.isError && tcall.args.join(' ') === 'type @s8f3k2p9:e9 --stdin' && tcall.stdin === 'báo cáo; $(whoami)', 'chữ gõ đi qua stdin, không nằm trong tham số');
  ok(/mật khẩu/.test((await ai.callTool('desktop_type', { ref: '@s8f3k2p9:e10', text: 'abc' }, { mode: 'edit', confirmed: true })).text), 'không gõ vào ô mật khẩu');
  ok((await ai.callTool('desktop_press', { app: 'Finder', combo: 'cmd+shift+backspace --force' }, { mode: 'edit', confirmed: true })).isError, 'phím có tham số lạ bị từ chối');
  const pr = await ai.callTool('desktop_press', { app: 'Finder', combo: 'Return' }, { mode: 'edit', confirmed: true });
  ok(!pr.isError && calls[calls.length - 1].args.join(' ') === 'press return --app Finder' && !calls.some((c) => c.args.includes('--force')), 'nhấn phím gửi đúng ứng dụng, không dùng --force');
  ok((await ai.callTool('desktop_press', { app: 'Facebook', combo: 'return' }, { mode: 'edit', confirmed: true })).isError, 'không nhấn phím vào Facebook');
  ok((await ai.callTool('desktop_launch', { app: 'Safari' }, { mode: 'edit', confirmed: true })).isError, 'không mở trình duyệt bằng lệnh này');
  const la = await ai.callTool('desktop_launch', { app: 'Calculator' }, { mode: 'edit', confirmed: true });
  ok(!la.isError && calls[calls.length - 1].args.join(' ') === 'launch Calculator --activate', 'mở ứng dụng sau khi đồng ý');
  const sc = await ai.callTool('desktop_scroll', { ref: '@s8f3k2p9:e8', direction: 'up', amount: 99 }, { mode: 'edit', confirmed: true });
  ok(!sc.isError && calls[calls.length - 1].args.join(' ') === 'scroll @s8f3k2p9:e8 --direction up --amount 20', 'cuộn có giới hạn số nấc');

  // tắt lại
  const tg2 = { method: 'POST', headers: {}, _body: { enabled: false } }; const t2 = {};
  await h(tg2, t2, new URL('http://x/api/desktop/toggle'));
  ok(t2.body.enabled === false && !(await names()).some((n) => n.startsWith('desktop_')), 'tắt: lệnh biến khỏi model');
  ok((await call(h, 'GET', '/api/other')).handled === false, 'không đụng đường khác');

  // bản thật (tuỳ chọn)
  if (process.env.AGENT_DESKTOP_BIN) {
    fs.writeFileSync(path.join(WS, 'socin-studio', 'desktop.json'), JSON.stringify({ enabled: true, bin: process.env.AGENT_DESKTOP_BIN }));
    const real = socinDesktop({ WS, json, body: async () => ({}), ai: { register() {} } });
    const s = await real.status();
    ok(s.installed && /^\d+\.\d+/.test(s.version || ''), `agent-desktop thật trả status (${s.version}, ${s.platform})`);
  }

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  fs.rmSync(WS, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
