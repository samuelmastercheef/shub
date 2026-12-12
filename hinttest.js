// Test chú thích MCP của sổ lệnh: mỗi lệnh khai đủ readOnlyHint, destructiveHint, idempotentHint, openWorldHint (boolean),
// đúng hành vi thật của trình xử lý (bảng dưới, mỗi lệnh một dòng), cổng MCP trả đúng chú thích, model không nhận trường annotations.
// Thêm lệnh mới thì phải khai chú thích ở lệnh và thêm vào bảng này. Không cần mạng.
const fs = require('fs'); const os = require('os'); const path = require('path');
const A = require('./public/aicore.js');
const Agent = require('./extension/socin-browser/agentcore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

// Mã 4 chữ số theo thứ tự readOnly, destructive, idempotent, openWorld (1 = true).
// Ví dụ vps_deploy '0101': không chỉ đọc, có thể phá huỷ (ghi đè bản đang chạy), không lặp an toàn, ra ngoài (GitHub, VPS).
const STUDIO = {
  hub_status: '1010', list_apps: '1010', open_app: '0010', list_repos: '1011', run_tests: '0001', test_reports: '1010', ci_status: '1010',
  ci_run: '0001', vps_servers: '1010', vps_status: '1011', vps_logs: '1011', vps_deploy: '0101', vps_backup: '0101', zoom_status: '1010',
  zoom_start: '0011', zoom_stop: '0010', zoom_restart: '0001', remote_devices: '1011', remote_connect: '0011', files_list: '1010',
  creator_projects: '1010', creator_project: '1010', creator_create: '0001', creator_ideas: '0101', creator_script: '0101', creator_render: '0100',
  creator_schedule: '0101', list_plugins: '1010', socin_me: '1011', socin_accounts: '1011', socin_create_draft: '0001', knowledge_search: '1011',
  knowledge_propose: '0001', web_search: '1011', web_read: '1011', seo_page_check: '1011', seo_schema: '1010', seo_sitemap: '1011',
  socin_remote_devices: '1011', desktop_status: '1010', desktop_apps: '1010', desktop_windows: '1010', desktop_snapshot: '1010',
  desktop_click: '0101', desktop_type: '0101', desktop_press: '0101', desktop_scroll: '0000', desktop_launch: '0010', list_flows: '1010',
  run_flow: '0101', list_agents: '1010', ask_agent: '0101', list_agent_groups: '1010', ask_agent_group: '0101', create_agent_group: '0000',
  import_agent_from_link: '1011', create_agent: '0001', user_memory: '0100', project_memory: '0100', project_files_search: '1010',
  project_file_read: '1010', artifact_create: '0000', artifact_update: '0000', artifact_read: '1010', thread_start: '0001', thread_message: '0001',
  thread_list: '1010', schedule_create: '0001', schedule_list: '1010', studio_intake: '1010', browser_status: '1010', browser_task: '0101',
  browser_tabs: '1010', browser_open: '0001', browser_read: '1011', browser_extract: '1011', browser_click: '0101', browser_type: '0101',
  browser_fill: '0011', terminal_run: '0101', terminal_read: '1010', socin_find: '1010', socin_run: '0101',
};
// Lệnh riêng của bản nội bộ (không có trong bản công khai): có thì phải khớp.
const OPTIONAL = { sgame_status: '1010', ai_run: '1001', gpu_models: '1011', gpu_run: '0001', gpu_estimate: '1011', gpu_job: '1011', gpu_jobs: '1011' };
// Lệnh của tiện ích trình duyệt (extension/socin-browser/agentcore.js).
const EXT = {
  read_page: '1011', get_text: '1011', find: '1011', click: '0101', type: '0101', fill_form: '0011', press_key: '0101', scroll: '1011',
  navigate: '0001', tab_open: '0001', tabs_list: '1010', tab_switch: '0010', wait: '1010', screenshot: '1011', extract_tables: '1011',
  extract_list: '1011', save_data: '0000', fill_profile: '0011', wait_for_user: '1010', get_verification_email: '1011', fill_code: '0011',
  open_verification_link: '0001', draft_for_manual_post: '1010',
};

const code = (a) => ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'].map((k) => (a[k] ? '1' : '0')).join('');
const full = (a) => !!a && A.HINT_KEYS.every((k) => typeof a[k] === 'boolean');

(async () => {
  // ---- hàm thuần ----
  ok(code(A.toolHints({ access: 'read' })) === '1010', 'chưa khai: lệnh read suy ra chỉ đọc, lặp an toàn');
  ok(code(A.toolHints({ access: 'files' })) === '0101', 'chưa khai: lệnh files suy ra thận trọng (có thể phá huỷ, ra ngoài)');
  ok(code(A.toolHints({ access: 'edit' })) === '0001', 'chưa khai: lệnh edit không chỉ đọc, có thể ra ngoài');
  ok(code(A.toolHints({ access: 'read', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } })) === '0101', 'đã khai đủ: dùng đúng giá trị khai');
  ok(code(A.toolHints({ access: 'read', annotations: { readOnlyHint: false } })) === '1010', 'khai thiếu: không tin nửa vời, suy ra từ quyền');

  // ---- sổ lệnh Socin Studio (dựng mọi module như server.js, thư mục tạm) ----
  const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'hint-'));
  const json = () => {}; const body = async () => ({}); const ROOT = __dirname;
  const ai = require('./socinai')({ WS, cfg: { port: 1 }, json, body, ROOT });
  const flow = require('./socinflow')({ WS, json, body, ai });
  const roles = require('./socinroles')({ WS, json, body, ai });
  require('./socinmemory')({ WS, json, body, ai, roles });
  const proj = require('./socinproject')({ WS, json, ai, ollamaUrl: () => ai.ollamaUrl() });
  require('./socinthreads')({ WS, json, body, ai, proj, flow });
  for (const m of ['socinintake', 'socinbrowser', 'socindesktop', 'socinterminal']) require('./' + m)({ WS, json, body, ai });
  require('./plugins')({ WS, ROOT, json, body, ai });

  const defs = ai.toolDefs();
  const byName = new Map(defs.map((d) => [d.name, d]));
  const want = { ...STUDIO, ...Object.fromEntries(Object.entries(OPTIONAL).filter(([n]) => byName.has(n))) };
  for (const d of defs) {
    const a = d.annotations;
    if (!full(a)) { ok(false, `${d.name}: khai đủ 4 chú thích boolean`); continue; }
    if (!want[d.name]) { ok(false, `${d.name}: có trong bảng chú thích của test`); continue; }
    ok(code(a) === want[d.name], `${d.name}: chú thích ${want[d.name]} đúng hành vi`);
    ok(a.readOnlyHint === (d.access === 'read'), `${d.name}: readOnlyHint khớp mức quyền ${d.access}`);
    if (a.readOnlyHint) ok(!a.destructiveHint, `${d.name}: lệnh chỉ đọc không phá huỷ`);
  }
  for (const n of Object.keys(STUDIO)) ok(byName.has(n), `bảng chú thích không có lệnh thừa: ${n}`);

  // ---- cổng MCP: tools/list trả đủ 4 chú thích theo lệnh ----
  fs.writeFileSync(path.join(WS, 'socin-studio', 'mcp.json'), JSON.stringify({ enabled: true, token: 'x'.repeat(30), mode: 'full', toolset: 'all' }));
  const list = (await ai.rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools;
  ok(list.length > 30 && list.every((t) => full(t.annotations)), 'cổng MCP: mọi lệnh có đủ 4 chú thích boolean');
  const vd = list.find((t) => t.name === 'vps_deploy'); const hs = list.find((t) => t.name === 'hub_status');
  ok(vd && code(vd.annotations) === STUDIO.vps_deploy && hs && code(hs.annotations) === STUDIO.hub_status, 'cổng MCP: vps_deploy phá huỷ/ra ngoài, hub_status chỉ đọc');
  const sent = await ai.allTools(false, { includeOff: true });
  ok(sent.every((t) => t.annotations === undefined), 'sổ lệnh gửi cho model không kèm annotations');

  // ---- tiện ích trình duyệt ----
  for (const t of Agent.TOOLS) {
    if (!full(t.annotations)) { ok(false, `tiện ích ${t.name}: khai đủ 4 chú thích`); continue; }
    ok(code(t.annotations) === EXT[t.name], `tiện ích ${t.name}: chú thích ${EXT[t.name]} đúng hành vi`);
  }
  ok(Object.keys(EXT).every((n) => Agent.TOOL_NAMES.has(n)), 'bảng tiện ích không có lệnh thừa');
  ok(Agent.MODEL_TOOLS.length === Agent.TOOLS.length && Agent.MODEL_TOOLS.every((t) => t.annotations === undefined && t.name && t.inputSchema), 'tiện ích: lệnh gửi model bỏ annotations, giữ tên và inputSchema');

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
