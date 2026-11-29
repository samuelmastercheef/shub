// Service worker của tiện ích Socin.
// - Bấm biểu tượng Socin là mở khung bên (sidepanel.html), nơi người dùng giao việc bằng lời.
// - Cầu nối Socin Studio: khi đã ghép, giữ một yêu cầu chờ việc (long-poll) tới Studio trên máy (127.0.0.1) để trợ lý chat,
//   Agent, Flow và AI khác qua cổng MCP của Studio gọi được trình duyệt như một công cụ (browser_read, browser_task...).
// - Mọi việc từ Studio vẫn qua đúng luật an toàn: trang chưa cho phép thì không làm, thao tác rủi ro hiện thẻ hỏi ở khung bên.
importScripts('policy.js', 'agentcore.js');
const P = self.SocinPolicy;
const A = self.SocinAgent;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.alarms.create('socin-poll', { periodInMinutes: 0.5 });
});
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create('socin-poll', { periodInMinutes: 0.5 }); startPoll(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'socin-poll') startPoll(); });

const store = {
  async get() { const s = await chrome.storage.local.get(['conn', 'mode', 'readOnlyExtra', 'bridge', 'sites']); return { conn: s.conn || null, mode: P.cleanMode(s.mode), readOnlyExtra: Array.isArray(s.readOnlyExtra) ? s.readOnlyExtra : [], bridge: s.bridge !== false, sites: Array.isArray(s.sites) ? s.sites : [] }; },
  async profile(name) {
    const s = await chrome.storage.local.get(['profiles', 'profileActive']); const list = Array.isArray(s.profiles) ? s.profiles : [];
    let p = null; if (name) { const n = P.norm(name); p = list.find((x) => P.norm(x.name) === n) || list.find((x) => P.norm(x.name).includes(n)); }
    if (!p) p = list.find((x) => x.id === s.profileActive) || list[0];
    return p && Object.values(p.data || {}).some((v) => String(v || '').trim()) ? p.data : null;
  },
};
chrome.storage.onChanged.addListener((ch) => { if (ch.conn || ch.bridge) { pollGen++; startPoll(); } });

// ---------- thẻ hỏi người dùng (cho việc từ Studio) ----------
const pending = new Map(); // id → { card, resolve, timer }
let seq = 0;
function ask(card, timeoutMs = 3 * 60 * 1000) {
  const id = 'c' + Date.now().toString(36) + (seq++);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); resolve(false); chrome.runtime.sendMessage({ type: 'socin:card-gone', id }).catch(() => {}); badge(); }, timeoutMs);
    pending.set(id, { card: { ...card, id }, resolve, timer });
    chrome.runtime.sendMessage({ type: 'socin:card', card: { ...card, id } }).catch(() => {});
    badge();
    try { chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Socin cần bạn xác nhận', message: card.kind === 'site' ? `Cho phép Socin trên ${card.host}? Bấm biểu tượng Socin để trả lời.` : card.kind === 'wait' ? `Đến lượt bạn trên ${card.host || 'trang'}: ${card.reason}. Làm xong thì bấm Tiếp tục trong khung Socin.` : `${card.label || 'Thao tác'} trên ${card.host || 'trang'}. Bấm biểu tượng Socin để trả lời.`, priority: 2 }); } catch {}
  });
}
function answer(id, ok) { const p = pending.get(id); if (!p) return; clearTimeout(p.timer); pending.delete(id); p.resolve(!!ok); badge(); try { chrome.notifications.clear(id); } catch {} }
function badge() { chrome.action.setBadgeText({ text: pending.size ? '!' : running ? '•' : '' }).catch(() => {}); chrome.action.setBadgeBackgroundColor({ color: pending.size ? '#FFB020' : '#0B7F8F' }).catch(() => {}); }

// ---------- việc từ Studio ----------
let running = null; // { id, abort }
const log = [];
function note(e) { log.unshift({ at: Date.now(), ...e }); log.length = Math.min(log.length, 30); chrome.runtime.sendMessage({ type: 'socin:log', log }).catch(() => {}); }

async function runJob(job, conn) {
  const st = await store.get();
  let tabId = Number(job.input && job.input.tab_id) || null;
  const ctl = { aborted: false };
  running = { id: job.id, abort: () => { ctl.aborted = true; } };
  badge();
  const tables = [];
  const once = new Set();
  const ex = A.createExecutor({
    getTabId: () => tabId, setTabId: (id) => { tabId = id; },
    settings: () => st,
    askSite: async ({ host, pattern, url }) => { const ok = await ask({ kind: 'site', host, pattern, url, from: 'studio', why: job.title || job.tool }); if (ok) once.add(pattern); return ok; },
    siteAllowed: async (pattern) => once.has(pattern) || (await store.get()).sites.includes(pattern),
    blockedOrigins: () => [conn.url],
    confirm: async ({ label, detail, host }) => ask({ kind: 'confirm', label, detail, host, from: 'studio' }),
    onData: async (t) => { tables.push(t); chrome.runtime.sendMessage({ type: 'socin:data', table: t, from: 'studio' }).catch(() => {}); return ''; },
    onDraft: async (d) => { chrome.runtime.sendMessage({ type: 'socin:draft', draft: d, from: 'studio' }).catch(() => {}); },
    profile: (name) => store.profile(name),
    waitUser: async ({ reason, host }) => ask({ kind: 'wait', reason, host, from: 'studio' }, 15 * 60 * 1000),
    mail: async ({ domain, waitSeconds }) => {
      try {
        const r = await fetch(conn.url.replace(/\/+$/, '') + '/api/browser/mail', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + conn.token }, body: JSON.stringify({ domain, waitSeconds }) });
        const d = await r.json().catch(() => ({})); return r.ok ? d : { ok: false, error: d.error || 'Studio trả ' + r.status };
      } catch { return { ok: false, error: 'Không kết nối được Socin Studio.' }; }
    },
    aborted: () => ctl.aborted,
  });
  note({ kind: 'job', tool: job.tool, title: job.title || '' });
  try {
    if (job.tool === 'task') {
      const task = String((job.input && job.input.task) || '').slice(0, 4000);
      if (job.input && /^https?:\/\//i.test(job.input.url || '')) { const r = await ex.run('tab_open', { url: job.input.url }); if (r.isError) return r; }
      await ex.overlay(true, 'Socin đang làm việc Studio giao');
      const model = A.createModel(conn);
      const out = await A.runTask([{ role: 'user', content: [{ type: 'text', text: task }] }], {
        model, executor: ex, aborted: () => ctl.aborted, maxSteps: 30,
        context: async () => A.contextFor({ tab: await ex.currentTab().catch(() => null), mode: st.mode, readOnlyExtra: st.readOnlyExtra }),
        onCall: (c, r) => note({ kind: 'call', tool: c.name, text: A.describeCall(c.name, c.input), ok: !r.isError }),
      });
      await ex.overlay(false);
      const last = [...out.messages].reverse().find((m) => m.role === 'assistant');
      const text = (last ? last.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '') || 'Xong.';
      const data = tables.map((t) => `\n\nBảng "${t.name}" (${t.rows.length} dòng), CSV:\n${P.toCsv(t.columns, t.rows).slice(0, 12000)}`).join('');
      return { text: (text + data).slice(0, 30000), isError: !!out.error, tables: tables.map((t) => ({ name: t.name, columns: t.columns, rows: t.rows.slice(0, 2000) })) };
    }
    if (!A.TOOL_NAMES.has(job.tool)) return { text: `Tiện ích chưa có lệnh "${job.tool}" (cập nhật tiện ích Socin).`, isError: true };
    const r = await ex.run(job.tool, job.input || {});
    if (tables.length) r.tables = tables;
    return r;
  } finally { running = null; badge(); }
}

// ---------- long-poll tới Studio ----------
let polling = false;
let pollGen = 0;
let status = { online: false, error: '', at: 0 };
function setStatus(s) { status = { ...status, ...s, at: Date.now() }; chrome.runtime.sendMessage({ type: 'socin:bridge', status }).catch(() => {}); }
async function startPoll() {
  if (polling) return;
  const st = await store.get();
  if (!st.conn || st.conn.kind !== 'studio' || !st.conn.token || !st.bridge) { setStatus({ online: false, error: st.conn && st.conn.kind === 'studio' && !st.bridge ? 'Đã tắt cầu nối' : '' }); return; }
  polling = true;
  const gen = pollGen;
  const base = st.conn.url.replace(/\/+$/, '');
  const H = { 'content-type': 'application/json', authorization: 'Bearer ' + st.conn.token };
  let backoff = 1000;
  try {
    while (gen === pollGen) {
      let r;
      try {
        r = await fetch(base + '/api/browser/poll', { method: 'POST', headers: H, body: JSON.stringify({ version: chrome.runtime.getManifest().version, busy: !!running }), signal: AbortSignal.timeout(35000) });
      } catch (e) {
        setStatus({ online: false, error: 'Không thấy Socin Studio trên máy (Studio đã bật chưa?)' });
        await new Promise((ok) => setTimeout(ok, backoff)); backoff = Math.min(backoff * 2, 25000);
        if (backoff >= 25000) break; // để báo thức 30 giây gọi lại, service worker được nghỉ
        continue;
      }
      if (r.status === 401) { setStatus({ online: false, error: 'Studio đã gỡ ghép trình duyệt này. Ghép lại trong Cài đặt.' }); break; }
      if (!r.ok) { setStatus({ online: false, error: 'Studio trả ' + r.status }); await new Promise((ok) => setTimeout(ok, 5000)); continue; }
      backoff = 1000;
      setStatus({ online: true, error: '' });
      const d = await r.json().catch(() => ({}));
      for (const job of Array.isArray(d.jobs) ? d.jobs : []) {
        let result;
        try { result = await runJob(job, st.conn); } catch (e) { result = { text: String(e.message || e), isError: true }; }
        await fetch(base + '/api/browser/result', { method: 'POST', headers: H, body: JSON.stringify({ id: job.id, result }) }).catch(() => {});
      }
    }
  } finally { polling = false; }
}
startPoll();

// ---------- tin nhắn từ khung bên và trang ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'socin:stop') {
    if (running) running.abort();
    chrome.runtime.sendMessage({ type: 'socin:stop-all' }).catch(() => {});
    reply({ ok: true }); return;
  }
  if (sender.id !== chrome.runtime.id || (sender.tab && msg.type !== 'socin:stop')) return; // chỉ khung bên của tiện ích được gửi các lệnh dưới
  if (msg.type === 'socin:pending') { reply({ cards: [...pending.values()].map((p) => p.card), status, log, running: !!running }); return; }
  if (msg.type === 'socin:answer') { answer(msg.id, msg.ok); reply({ ok: true }); return; }
  if (msg.type === 'socin:repoll') { pollGen++; setTimeout(startPoll, 50); reply({ ok: true }); return; }
});
chrome.notifications && chrome.notifications.onClicked && chrome.notifications.onClicked.addListener(async () => {
  try { const w = await chrome.windows.getLastFocused(); await chrome.sidePanel.open({ windowId: w.id }); } catch {}
});
