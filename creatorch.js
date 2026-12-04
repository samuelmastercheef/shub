// S Creator · Kết nối kênh qua API: YouTube cài ngay trên máy (OAuth Google của bạn) + đồng bộ hai chiều với Socin.
// - Trên máy: nhập Client ID/secret một lần, bấm "Nối kênh", S Creator tải video thẳng từ máy lên YouTube khi tới giờ.
// - Socin → máy: kênh TikTok/Threads/YouTube đã nối trên Socin hiện ra để chọn; token/secret ở lại Socin.
//   Bài YouTube đẩy lên Socin chờ người duyệt; duyệt xong S Creator xin phiên tải từ Socin và tải video từ máy (Socin không nhận video).
// - Máy → Socin: kênh YouTube nối trên máy được đẩy lên Socin (cùng app Google), trạng thái bài đã gửi được kéo về lịch đăng.
// Bí mật (Client secret, token kênh) lưu ở channels.json quyền 600, không bao giờ trả về trình duyệt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GAUTH = () => process.env.SHUB_GOOGLE_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth';
const GTOKEN = () => process.env.SHUB_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const YTAPI = () => process.env.SHUB_YT_API || 'https://www.googleapis.com';
const SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';
const CHUNK = 8 * 1024 * 1024; // bội 256 KiB theo yêu cầu của YouTube
const PRIV = ['private', 'unlisted', 'public'];

module.exports = function initChannels({ DIR, PROJ, OUT, rj, wj, bad, socin, hasSocin, save }) {
  const F = path.join(DIR, 'channels.json');
  const get = () => { const o = rj(F, {}); o.youtube = { clientId: '', clientSecret: '', privacy: 'private', channels: [], ...(o.youtube || {}) }; o.socin = o.socin || null; return o; };
  const put = (o) => wj(F, o, 0o600);
  const states = new Map(); // state OAuth → { redirect, at }
  const clip = (s, n = 200) => String(s ?? '').replace(/[\r\n]+/g, ' ').slice(0, n);

  // ---- Google ----
  async function gjson(r) { let j = null; try { j = await r.json(); } catch {} return j || {}; }
  const gerr = (j, st) => clip((j.error && (j.error.message || j.error)) || j.error_description || ('HTTP ' + st));
  async function token(form) {
    const y = get().youtube; if (!y.clientId || !y.clientSecret) bad('Chưa nhập Client ID và Client secret của YouTube');
    const r = await fetch(GTOKEN(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: y.clientId, client_secret: y.clientSecret, ...form }).toString(), signal: AbortSignal.timeout(20000) }).catch(() => bad('Không kết nối được Google', 502));
    const j = await gjson(r); if (!r.ok || !j.access_token) bad('Google: ' + gerr(j, r.status), r.status === 400 || r.status === 401 ? 409 : 502); return j;
  }
  async function accessFor(channelId) {
    const o = get(); const c = o.youtube.channels.find((x) => x.channelId === channelId); if (!c) bad('Kênh YouTube này chưa nối trên máy (bấm Nối kênh)', 404);
    if (c.access && c.accessExp - 120000 > Date.now()) return c.access;
    let j; try { j = await token({ grant_type: 'refresh_token', refresh_token: c.refresh }); } catch (e) { if (e.status === 409) bad('Kênh "' + c.title + '" cần nối lại (token hết hạn hoặc bị thu hồi)', 409); throw e; }
    c.access = j.access_token; c.accessExp = Date.now() + (Number(j.expires_in) || 3600) * 1000; put(o); return c.access;
  }
  async function myChannel(access) {
    const r = await fetch(YTAPI() + '/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: 'Bearer ' + access }, signal: AbortSignal.timeout(20000) }).catch(() => bad('Không kết nối được YouTube', 502));
    const j = await gjson(r); if (!r.ok) bad('YouTube: ' + gerr(j, r.status), 502);
    const it = (j.items || [])[0]; if (!it || !it.id) bad('Tài khoản Google này chưa có kênh YouTube'); return { channelId: it.id, title: clip((it.snippet || {}).title, 120) || 'YouTube' };
  }
  /** PUT video vào phiên tải "resumable" (của máy, hoặc do Socin xin). Trả mã video. */
  async function putVideo(url, file, mime) {
    const size = fs.statSync(file).size; const fd = fs.openSync(file, 'r');
    try {
      for (let off = 0; off < size;) {
        const n = Math.min(CHUNK, size - off); const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, off);
        const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': mime, 'Content-Range': `bytes ${off}-${off + n - 1}/${size}` }, body: buf, signal: AbortSignal.timeout(300000) }).catch((e) => bad('Mất kết nối khi tải video lên YouTube: ' + e.message, 502));
        if (r.status === 308) { const rg = /bytes=0-(\d+)/.exec(r.headers.get('range') || ''); off = rg ? Number(rg[1]) + 1 : off + n; continue; }
        const j = await gjson(r); if (!r.ok) bad('YouTube không nhận video: ' + gerr(j, r.status), 502);
        if (!j.id) bad('YouTube không trả mã video', 502); return j.id;
      }
      bad('Video rỗng');
    } finally { fs.closeSync(fd); }
  }
  const tagsOf = (text) => [...new Set((String(text).match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1).slice(0, 60)))].slice(0, 15);
  const videoOf = (p) => { const f = path.join(OUT, p.id, 'video.mp4'); if (!fs.existsSync(f)) bad('Chưa có video: dựng video ở bước 5 trước'); return f; };

  /** Đăng bằng YouTube API trên máy (adapter "youtube"): tải thẳng, không qua Socin. */
  /** Đặt ảnh bìa cho video vừa tải (thumbnails.set, PNG/JPEG ≤ 2 MB; kênh cần xác minh số điện thoại mới đặt được). */
  async function setThumb(access, vid, file) {
    const buf = fs.readFileSync(file); if (buf.length > 2e6) bad('Ảnh bìa quá 2 MB');
    const r = await fetch(YTAPI() + '/upload/youtube/v3/thumbnails/set?videoId=' + encodeURIComponent(vid) + '&uploadType=media', { method: 'POST', headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'image/png' }, body: buf, signal: AbortSignal.timeout(60000) }).catch(() => bad('Không kết nối được YouTube', 502));
    if (!r.ok) { const j = await gjson(r); bad('Ảnh bìa: ' + gerr(j, r.status), 502); }
  }
  async function publishLocal(p, it, thumb) {
    const file = videoOf(p); const channelId = String(it.accountId || '').replace(/^yt:/, '');
    const access = await accessFor(channelId); const size = fs.statSync(file).size; const y = get().youtube;
    const title = clip(it.title || p.name, 100).replace(/[<>]/g, '') || 'Video'; const desc = String(it.caption ?? '').slice(0, 5000).replace(/[<>]/g, ''); const o = it.opt || {};
    let n = 0; const tags = (Array.isArray(it.tags) ? it.tags : []).map((t) => String(t).replace(/[<>,]/g, '').slice(0, 60)).filter((t) => t && (n += t.length + 1) <= 500);
    const r = await fetch(YTAPI() + '/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', { method: 'POST', headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
      body: JSON.stringify({ snippet: { title, description: desc, tags: tags.length ? tags : tagsOf(desc), categoryId: o.categoryId || '22', defaultLanguage: o.lang || 'vi', defaultAudioLanguage: o.lang || 'vi' }, status: { privacyStatus: PRIV.includes(o.privacy) ? o.privacy : PRIV.includes(y.privacy) ? y.privacy : 'private', selfDeclaredMadeForKids: !!o.kids, containsSyntheticMedia: !!o.synthetic } }), signal: AbortSignal.timeout(30000) }).catch(() => bad('Không kết nối được YouTube', 502));
    if (!r.ok) { const j = await gjson(r); bad('YouTube: ' + gerr(j, r.status), r.status === 401 ? 409 : 502); }
    const loc = r.headers.get('location'); if (!loc) bad('YouTube không mở phiên tải', 502);
    const vid = await putVideo(loc, file, 'video/mp4'); const out = { videoId: vid, url: 'https://youtu.be/' + vid, via: 'youtube-api' };
    if (thumb) { try { await setThumb(access, vid, path.join(OUT, p.id, thumb)); out.thumb = thumb; } catch (e) { out.thumbNote = e.message; } }
    return out;
  }

  // ---- Socin ----
  async function pullSocin() {
    let r; try { r = await socin('/api/integration/creator/channels', 'GET'); } catch (e) { if (e.status !== 502) throw e; r = { ...(await socin('/api/integration/creator/accounts', 'GET')), old: true }; } // Socin bản cũ chưa có /channels
    const o = get();
    o.socin = { at: Date.now(), accounts: (r.accounts || []).map((a) => ({ id: a.id, platform: a.platform, display_name: a.display_name, status: a.status, channel_id: a.channel_id || null })), youtube: r.youtube || null, links: { tiktok: (r.tiktok || {}).connect_url, threads: (r.threads || {}).connect_url } };
    put(o); return o.socin;
  }
  /** Đẩy kênh YouTube nối trên máy lên Socin (cùng app Google). Socin chưa có app thì gửi kèm secret để chủ doanh nghiệp lưu luôn. */
  async function pushChannels(report) {
    const o = get(); const y = o.youtube; const sy = (o.socin && o.socin.youtube) || {};
    const onSocin = new Set(((o.socin && o.socin.accounts) || []).filter((a) => a.platform === 'youtube').map((a) => a.channel_id));
    for (const c of y.channels) {
      if (onSocin.has(c.channelId)) { report.push(`YouTube "${c.title}": đã có trên Socin`); continue; }
      if (sy.enabled && sy.client_id && sy.client_id !== y.clientId) { report.push(`YouTube "${c.title}": Socin dùng app Google khác nên không đẩy được. Dùng cùng Client ID với Socin, hoặc nối kênh trên Socin.`); continue; }
      try {
        const r = await socin('/api/integration/creator/youtube/import', 'POST', { client_id: y.clientId, refresh_token: c.refresh, ...(sy.enabled ? {} : { client_secret: y.clientSecret }) });
        c.socinId = r.id; report.push(`YouTube "${c.title}": đã đẩy lên Socin${r.keys_saved ? ' (kèm app Google cho doanh nghiệp)' : ''}`);
      } catch (e) { report.push(`YouTube "${c.title}": ${e.message}`); }
    }
    const cur = get(); cur.youtube.channels.forEach((c) => { const m = y.channels.find((x) => x.channelId === c.channelId); if (m && m.socinId) c.socinId = m.socinId; }); put(cur);
  }
  const files = () => fs.readdirSync(PROJ).filter((x) => x.endsWith('.json')).map((f) => path.join(PROJ, f));
  /** Kéo trạng thái bài đã gửi lên Socin về lịch đăng; bài YouTube đã duyệt và tới giờ thì tải video từ máy lên. */
  async function syncPosts(report) {
    let nUp = 0, nSt = 0;
    for (const f of files()) {
      const p = rj(f, null); if (!p || !Array.isArray(p.schedule)) continue;
      const its = p.schedule.filter((x) => x.status === 'sent' && x.adapter === 'socin' && (!x.remote || !['sent', 'canceled', 'deleted'].includes(x.remote.status)));
      if (!its.length) continue;
      const refs = its.map((x) => p.id + ':' + x.id);
      let posts = []; try { posts = (await socin('/api/integration/creator/posts?refs=' + encodeURIComponent(refs.join(',')), 'GET')).posts || []; } catch (e) { report.push('Trạng thái bài: ' + e.message); return { nUp, nSt }; }
      let ch = false;
      for (const it of its) {
        const r = posts.find((x) => x.external_ref === p.id + ':' + it.id); if (!r) continue;
        const before = JSON.stringify(it.remote || {}); it.remote = { status: r.status, error: r.error || '', url: r.url || '', at: Date.now() }; if (JSON.stringify(it.remote) !== before) { ch = true; nSt++; }
        if (it.platform === 'youtube' && r.status === 'approved' && (!r.next_at || new Date(r.next_at).getTime() <= Date.now())) {
          try {
            const file = videoOf(p); const s = await socin(`/api/integration/creator/youtube/${r.post_id}/start-upload`, 'POST', {});
            try { const vid = await putVideo(s.upload_url, file, s.mime || 'video/mp4'); await socin(`/api/integration/creator/youtube/${r.post_id}/uploaded`, 'POST', { video_id: vid }); it.remote = { status: 'processing', error: '', url: 'https://youtu.be/' + vid, at: Date.now() }; nUp++; report.push(`Đã tải video "${it.title}" lên YouTube`); }
            catch (e) { await socin(`/api/integration/creator/youtube/${r.post_id}/upload-failed`, 'POST', { message: e.message }).catch(() => {}); throw e; }
          } catch (e) { it.remote.error = e.message; report.push(`YouTube "${it.title}": ${e.message}`); }
          ch = true;
        }
      }
      if (ch) save(p);
    }
    return { nUp, nSt };
  }
  /** Nút "Đồng bộ với Socin": kéo kênh về, đẩy kênh máy lên, kéo trạng thái bài và tải video YouTube đã duyệt. */
  async function sync(opt = {}) {
    if (!hasSocin()) bad('Chưa đăng nhập Socin: đăng nhập ở Socin Studio hoặc dán token ở mục Hạ tầng Socin');
    const report = [];
    await pullSocin();
    if (opt.push !== false && get().youtube.channels.length) { await pushChannels(report); await pullSocin(); }
    const n = await syncPosts(report);
    const o = get(); o.lastSync = { at: Date.now(), report: report.slice(0, 30) }; put(o);
    return { report, uploaded: n.nUp, updated: n.nSt, socin: o.socin };
  }
  let lastAuto = 0;
  /** Gọi từ vòng hẹn giờ của S Creator: 5 phút một lần, chỉ khi có bài đang chờ bên Socin. Không đẩy kênh (việc đó chỉ làm khi bấm nút). */
  async function autoSync() {
    if (Date.now() - lastAuto < 5 * 60000 || !hasSocin()) return; lastAuto = Date.now();
    const waiting = files().some((f) => { const p = rj(f, null); return p && (p.schedule || []).some((x) => x.status === 'sent' && x.adapter === 'socin' && (!x.remote || !['sent', 'canceled', 'deleted', 'failed', 'rejected'].includes(x.remote.status))); });
    if (waiting) await syncPosts([]).catch(() => {});
  }

  /** Danh sách tài khoản cho ô chọn kênh: kênh trên Socin (đăng qua Socin) + kênh YouTube nối trên máy (đăng thẳng). */
  async function accounts() {
    let s = get().socin; const errs = [];
    if (hasSocin()) { try { s = await pullSocin(); } catch (e) { errs.push(e); } }
    const out = ((s && s.accounts) || []).map((a) => ({ ...a, adapter: 'socin', source: 'Socin' }));
    get().youtube.channels.forEach((c) => out.push({ id: 'yt:' + c.channelId, platform: 'youtube', display_name: c.title, adapter: 'youtube', source: 'trên máy', channel_id: c.channelId }));
    if (!out.length && errs.length) throw errs[0]; // không có kênh nào để chọn: báo đúng lỗi kết nối Socin
    return out;
  }
  const pub = (req) => { const o = get(); const y = o.youtube; return { youtube: { hasApp: !!(y.clientId && y.clientSecret), clientId: y.clientId, privacy: y.privacy, redirectUri: redirectOf(req), channels: y.channels.map((c) => ({ channelId: c.channelId, title: c.title, onSocin: !!c.socinId || !!((o.socin && o.socin.accounts) || []).find((a) => a.channel_id === c.channelId), at: c.at })) }, socin: o.socin, linked: hasSocin(), lastSync: o.lastSync || null }; };
  function redirectOf(req) { const m = /:(\d{2,5})$/.exec(String((req && req.headers.host) || '')); return `http://localhost:${m ? m[1] : 4777}/api/cr/ch/yt/callback`; }

  const page = (res, ok, msg) => { res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!DOCTYPE html><meta charset="utf-8"><title>S Creator · YouTube</title><body style="font:16px sans-serif;padding:40px;text-align:center"><h2>${ok ? '✅' : '⚠️'} ${msg.replace(/[<>&]/g, '')}</h2><p>Đóng tab này và quay lại S Creator → Kết nối.</p></body>`); };

  /** Trả true nếu đã xử lý. route = phần sau /api/cr/. */
  async function handle(route, req, res, q, b, json) {
    if (route === 'ch/yt/callback') {
      const st = states.get(String(q.get('state') || '')); states.delete(String(q.get('state') || ''));
      if (!st || Date.now() - st.at > 10 * 60000) return page(res, false, 'Phiên nối kênh đã hết hạn, bấm Nối kênh lại'), true;
      if (q.get('error') || !q.get('code')) return page(res, false, 'Bạn đã không cho phép'), true;
      try {
        const j = await token({ grant_type: 'authorization_code', code: String(q.get('code')), redirect_uri: st.redirect }); if (!j.refresh_token) bad('Google không cấp refresh token: gỡ quyền app ở myaccount.google.com rồi nối lại');
        const info = await myChannel(j.access_token); const o = get(); const old = o.youtube.channels.find((c) => c.channelId === info.channelId);
        const c = { ...(old || {}), channelId: info.channelId, title: info.title, refresh: j.refresh_token, access: j.access_token, accessExp: Date.now() + (Number(j.expires_in) || 3600) * 1000, at: Date.now() };
        o.youtube.channels = [...o.youtube.channels.filter((x) => x.channelId !== c.channelId), c].slice(0, 20); put(o);
        return page(res, true, `Đã nối kênh "${info.title}"`), true;
      } catch (e) { return page(res, false, e.message), true; }
    }
    if (!route.startsWith('ch/')) return false;
    if (route === 'ch/state') return json(res, 200, { ok: true, ...pub(req) }), true;
    if (route === 'ch/accounts') return json(res, 200, { ok: true, accounts: await accounts() }), true;
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST' }), true;
    if (route === 'ch/yt/app') {
      const o = get(); const y = o.youtube;
      if (b.clientId !== undefined) { const v = String(b.clientId).trim(); if (v && !/^[\w.-]{8,200}$/.test(v)) bad('Client ID không hợp lệ'); if (v !== y.clientId && y.channels.length) bad('Đổi app Google thì token các kênh cũ không dùng được: gỡ các kênh trước'); y.clientId = v; }
      if (b.clientSecret) { const v = String(b.clientSecret).trim(); if (!/^[\w.~-]{8,200}$/.test(v)) bad('Client secret không hợp lệ'); y.clientSecret = v; }
      if (b.clearApp) { if (y.channels.length) bad('Gỡ các kênh trước'); y.clientId = ''; y.clientSecret = ''; }
      if (b.privacy !== undefined) { if (!PRIV.includes(b.privacy)) bad('Quyền riêng tư không hợp lệ'); y.privacy = b.privacy; }
      put(o); return json(res, 200, { ok: true, ...pub(req) }), true;
    }
    if (route === 'ch/yt/connect') {
      const y = get().youtube; if (!y.clientId || !y.clientSecret) bad('Nhập Client ID và Client secret trước');
      const state = crypto.randomBytes(24).toString('hex'); const redirect = redirectOf(req); states.set(state, { at: Date.now(), redirect }); if (states.size > 50) states.delete(states.keys().next().value);
      const u = GAUTH() + '?' + new URLSearchParams({ client_id: y.clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true', state }).toString();
      return json(res, 200, { ok: true, url: u, redirectUri: redirect }), true;
    }
    if (route === 'ch/yt/remove') { const o = get(); o.youtube.channels = o.youtube.channels.filter((c) => c.channelId !== String(b.channelId || '')); put(o); return json(res, 200, { ok: true, ...pub(req) }), true; }
    if (route === 'ch/sync') { const r = await sync({ push: b.push !== false }); return json(res, 200, { ok: true, ...r, state: pub(req) }), true; }
    return false;
  }
  return { handle, publishLocal, accounts, autoSync, sync, youtubePrivacy: () => get().youtube.privacy };
};
