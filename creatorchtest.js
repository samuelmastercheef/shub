const PORT = require('./testport.js'); const PORT_4795 = PORT();
// Test S Creator · kênh đăng qua API: YouTube cài trên máy (Google giả) + đồng bộ hai chiều với Socin (Socin giả).
const { spawn } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubch-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const rd = (q) => new Promise((r) => { const a = []; q.on('data', (d) => a.push(d)); q.on('end', () => r(Buffer.concat(a))); });
const J = (r, c, o, h = {}) => { r.writeHead(c, { 'Content-Type': 'application/json', ...h }); r.end(JSON.stringify(o)); };

// ---- Google giả ----
const G = { tokens: [], inits: [], puts: 0, bytes: 0, thumbs: [] };
const google = http.createServer(async (q, r) => {
  const b = await rd(q); const u = new URL(q.url, 'http://x');
  if (u.pathname === '/token') { const f = new URLSearchParams(b.toString()); G.tokens.push(Object.fromEntries(f)); if (f.get('client_secret') !== 'sec-local-123') return J(r, 401, { error: 'invalid_client' }); if (f.get('grant_type') === 'authorization_code') return J(r, 200, { access_token: 'AT-9', refresh_token: 'RT-local-9', expires_in: 3600 }); return J(r, 200, { access_token: 'AT-9', expires_in: 3600 }); }
  if (u.pathname === '/youtube/v3/channels') return J(r, 200, { items: [{ id: 'ch9', snippet: { title: 'Kênh Máy' } }] });
  if (u.pathname === '/upload/youtube/v3/videos' && q.method === 'POST') { G.inits.push({ auth: q.headers.authorization, len: q.headers['x-upload-content-length'], body: JSON.parse(b.toString()) }); r.writeHead(200, { Location: `http://127.0.0.1:${google.address().port}/up/s1` }); return r.end(); }
  if (u.pathname === '/upload/youtube/v3/thumbnails/set' && q.method === 'POST') { G.thumbs.push({ vid: u.searchParams.get('videoId'), type: q.headers['content-type'], len: b.length }); return J(r, 200, { items: [{}] }); }
  if (u.pathname.startsWith('/up/') && q.method === 'PUT') { G.puts++; G.bytes += b.length; return J(r, 200, { id: 'vidLocal01' }); }
  J(r, 404, {});
});
// ---- Socin giả ----
const S = { imports: [], posts: [], started: 0, uploaded: [] };
const socin = http.createServer(async (q, r) => {
  const b = await rd(q); const u = new URL(q.url, 'http://x');
  if (q.headers.authorization !== 'Bearer tok_1234567890abcdef') return J(r, 401, { error: 'unauthorized' });
  if (u.pathname === '/api/integration/creator/channels') return J(r, 200, { accounts: [{ id: 'acc-tt', platform: 'tiktok', display_name: 'tt1', status: 'online' }, { id: 'acc-yt', platform: 'youtube', display_name: 'Kênh Socin', status: 'online', channel_id: 'chS' }, ...S.imports.map((x, i) => ({ id: 'imp' + i, platform: 'youtube', display_name: 'Kênh Máy', status: 'online', channel_id: 'ch9' }))], youtube: { enabled: true, client_id: 'cid-socin-chung', source: 'tenant', per_day: 6, connect_url: 'https://app.socin.org/app#youtube' }, tiktok: { connect_url: 'x' } });
  if (u.pathname === '/api/integration/creator/youtube/import') { const j = JSON.parse(b.toString()); S.imports.push(j); return J(r, 200, { ok: true, id: 'imp0', channel_id: 'ch9' }); }
  if (u.pathname === '/api/integration/creator/posts' && q.method === 'POST') { const j = JSON.parse(b.toString()); S.posts.push(j); return J(r, 201, { id: 'post-' + S.posts.length, status: j.submit ? 'pending_approval' : 'draft' }); }
  if (u.pathname === '/api/integration/creator/posts') { const refs = (u.searchParams.get('refs') || '').split(','); return J(r, 200, { posts: S.posts.filter((p) => refs.includes(p.external_ref)).map((p, i) => ({ external_ref: p.external_ref, platform: p.platform, post_id: 'post-1', status: S.uploaded.length ? 'processing' : 'approved', next_at: null, url: S.uploaded.length ? 'https://youtu.be/' + S.uploaded[0] : null })) }); }
  if (u.pathname === '/api/integration/creator/youtube/post-1/start-upload') { S.started++; return J(r, 200, { upload_url: `http://127.0.0.1:${google.address().port}/up/s2`, mime: 'video/mp4' }); }
  if (u.pathname === '/api/integration/creator/youtube/post-1/uploaded') { S.uploaded.push(JSON.parse(b.toString()).video_id); return J(r, 200, { ok: true }); }
  J(r, 404, {});
});
const req = (method, p, o, port) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: '127.0.0.1:' + port } }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch {} res({ s: r.statusCode, j, t: d }); }); }); if (o) rq.write(JSON.stringify(o)); rq.end(); });
const post = (p, o, port) => req('POST', p, o || {}, port); const get = (p, port) => req('GET', p, null, port);

google.listen(0, () => socin.listen(0, async () => {
  const P = PORT_4795; fs.writeFileSync(path.join(T, 'c.json'), JSON.stringify({ port: P, workspace: WS }));
  const gb = 'http://127.0.0.1:' + google.address().port;
  const srv = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_CONFIG: path.join(T, 'c.json'), SHUB_NO_TIMER: '1', SHUB_GOOGLE_AUTH: gb + '/auth', SHUB_GOOGLE_TOKEN: gb + '/token', SHUB_YT_API: gb }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 900));
  try {
    // 1) chưa có gì
    let st = await get('/api/cr/ch/state', P); ok(st.s === 200 && st.j.youtube.hasApp === false && st.j.linked === false, 'trạng thái ban đầu: chưa có app, chưa nối Socin');
    ok(st.j.youtube.redirectUri === `http://localhost:${P}/api/cr/ch/yt/callback`, 'địa chỉ chuyển hướng theo cổng đang chạy');
    ok((await post('/api/cr/ch/sync', {}, P)).s === 400, 'đồng bộ khi chưa nối Socin bị chặn rõ ràng');
    ok((await post('/api/cr/ch/yt/connect', {}, P)).s === 400, 'nối kênh khi chưa có app bị chặn');
    // 2) tự cài YouTube trên máy
    ok((await post('/api/cr/ch/yt/app', { clientId: 'cid local' }, P)).s === 400, 'Client ID sai định dạng bị chặn');
    st = await post('/api/cr/ch/yt/app', { clientId: 'cid-local-may', clientSecret: 'sec-local-123', privacy: 'unlisted' }, P);
    ok(st.s === 200 && st.j.youtube.hasApp && st.j.youtube.privacy === 'unlisted' && !st.t.includes('sec-local-123'), 'lưu app: không trả secret về trình duyệt');
    ok((fs.statSync(path.join(WS, 'creator', 'channels.json')).mode & 0o777) === 0o600, 'channels.json quyền 600');
    const c = await post('/api/cr/ch/yt/connect', {}, P); const au = new URL(c.j.url);
    ok(au.searchParams.get('client_id') === 'cid-local-may' && au.searchParams.get('access_type') === 'offline' && au.searchParams.get('scope').includes('youtube.upload'), 'đường đăng nhập Google: offline + quyền tải video');
    ok((await get('/api/cr/ch/yt/callback?code=abc&state=sai', P)).s === 400, 'state lạ bị từ chối');
    const cb = await get(`/api/cr/ch/yt/callback?code=abc&state=${au.searchParams.get('state')}`, P);
    ok(cb.s === 200 && cb.t.includes('Kênh Máy'), 'callback: nối kênh thành công');
    ok(G.tokens.some((t) => t.grant_type === 'authorization_code' && t.redirect_uri === `http://localhost:${P}/api/cr/ch/yt/callback`), 'đổi mã bằng đúng địa chỉ chuyển hướng');
    ok((await get(`/api/cr/ch/yt/callback?code=abc&state=${au.searchParams.get('state')}`, P)).s === 400, 'state chỉ dùng một lần');
    st = await get('/api/cr/ch/state', P); ok(st.j.youtube.channels.length === 1 && st.j.youtube.channels[0].channelId === 'ch9' && !st.t.includes('RT-local-9'), 'kênh hiện ra, không lộ token');
    ok((await post('/api/cr/ch/yt/app', { clientId: 'cid-khac-han' }, P)).s === 400, 'đổi app khi còn kênh bị chặn');
    let acc = await get('/api/cr/socin/accounts', P); ok(acc.s === 200 && acc.j.accounts.length === 1 && acc.j.accounts[0].adapter === 'youtube' && acc.j.accounts[0].id === 'yt:ch9', 'chưa có Socin vẫn chọn được kênh YouTube trên máy');
    // 3) đăng thẳng YouTube từ máy
    const pr = await post('/api/cr/project/save', { name: 'Thử kênh', concept: 'video thử kênh youtube', channels: [{ platform: 'youtube', accountId: 'yt:ch9', accountName: 'Kênh Máy', adapter: 'youtube' }, { platform: 'tiktok', adapter: 'youtube' }] }, P);
    ok(pr.s === 200 && pr.j.project.channels[0].adapter === 'youtube' && pr.j.project.channels[1].adapter === 'socin', 'adapter youtube chỉ nhận cho kênh YouTube');
    const id = pr.j.project.id; const vd = path.join(WS, 'downloads', 'creator', id); fs.mkdirSync(vd, { recursive: true }); fs.writeFileSync(path.join(vd, 'video.mp4'), Buffer.alloc(3000, 1));
    const pf = path.join(WS, 'creator', 'projects', id + '.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8'));
    pj.schedule = [{ id: 'i1', platform: 'youtube', accountId: 'yt:ch9', accountName: 'Kênh Máy', adapter: 'youtube', runAt: new Date().toISOString(), status: 'queued', auto: false, title: 'Video <thử>', caption: 'Mô tả #meo #von' },
      { id: 'i2', platform: 'youtube', accountId: 'acc-yt', accountName: 'Kênh Socin', adapter: 'socin', runAt: new Date(Date.now() + 3600e3).toISOString(), status: 'queued', auto: false, title: 'Qua Socin', caption: 'x #a' }];
    fs.writeFileSync(pf, JSON.stringify(pj));
    let s1 = await post('/api/cr/schedule/send', { id, item: 'i1' }, P); const it1 = (s1.j.project || {}).schedule ? s1.j.project.schedule.find((x) => x.id === 'i1') : null;
    ok(it1 && it1.status === 'sent' && it1.result.url === 'https://youtu.be/vidLocal01', 'gửi ngay: tải thẳng lên YouTube, có link video');
    ok(G.inits.length === 1 && G.inits[0].body.status.privacyStatus === 'unlisted' && G.inits[0].body.snippet.title === 'Video thử' && G.inits[0].body.snippet.tags.join() === 'meo,von' && G.inits[0].len === '3000' && G.bytes === 3000, 'siêu dữ liệu đúng (quyền riêng tư, tiêu đề sạch, thẻ từ hashtag), đủ byte');
    // 3b) gói đăng YouTube: danh mục, ngôn ngữ, trẻ em, nội dung AI, thẻ riêng, ảnh bìa 16:9
    { const pj2 = JSON.parse(fs.readFileSync(pf, 'utf8')); fs.writeFileSync(path.join(vd, 'cover-16x9.png'), Buffer.alloc(1200, 2));
      pj2.schedule.push({ id: 'i3', platform: 'youtube', accountId: 'yt:ch9', adapter: 'youtube', runAt: new Date().toISOString(), status: 'queued', auto: false, title: 'Có gói', caption: 'Mô tả #x', tags: ['quản lý vốn', 'tài chính'], opt: { categoryId: '27', lang: 'vi', kids: false, synthetic: true, privacy: 'public', thumb: '16x9' } }); fs.writeFileSync(pf, JSON.stringify(pj2));
      const s3 = await post('/api/cr/schedule/send', { id, item: 'i3' }, P); const it3 = s3.j.project.schedule.find((x) => x.id === 'i3'); const b3 = G.inits[1].body;
      ok(it3.status === 'sent' && b3.snippet.categoryId === '27' && b3.snippet.defaultLanguage === 'vi' && b3.snippet.tags.join() === 'quản lý vốn,tài chính' && b3.status.privacyStatus === 'public' && b3.status.containsSyntheticMedia === true && b3.status.selfDeclaredMadeForKids === false, 'YouTube trên máy: dùng gói đăng (danh mục, thẻ, hiển thị riêng, khai báo AI)');
      ok(G.thumbs.length === 1 && G.thumbs[0].vid === 'vidLocal01' && G.thumbs[0].len === 1200 && it3.result.thumb === 'cover-16x9.png', 'đặt ảnh bìa 16:9 sau khi tải video'); }
    // 4) nối Socin, đồng bộ 2 bên
    ok((await post('/api/cr/settings/save', { socinBaseUrl: 'http://127.0.0.1:' + socin.address().port, socinToken: 'tok_1234567890abcdef' }, P)).s === 200, 'lưu kết nối Socin');
    let sy = await post('/api/cr/ch/sync', { push: true }, P);
    ok(sy.s === 200 && S.imports.length === 0 && sy.j.report.some((x) => x.includes('app Google khác')), 'Socin dùng Client ID khác: không đẩy token, báo rõ');
    // cùng Client ID với Socin → đẩy được
    await post('/api/cr/ch/yt/remove', { channelId: 'ch9' }, P); await post('/api/cr/ch/yt/app', { clientId: 'cid-socin-chung' }, P);
    const c2 = await post('/api/cr/ch/yt/connect', {}, P); await get(`/api/cr/ch/yt/callback?code=abc&state=${new URL(c2.j.url).searchParams.get('state')}`, P);
    sy = await post('/api/cr/ch/sync', { push: true }, P);
    ok(S.imports.length === 1 && S.imports[0].client_id === 'cid-socin-chung' && S.imports[0].refresh_token === 'RT-local-9' && !S.imports[0].client_secret, 'cùng app: đẩy kênh lên Socin (không gửi secret khi Socin đã có app)');
    st = await get('/api/cr/ch/state', P); ok(st.j.youtube.channels[0].onSocin === true && st.j.socin.accounts.length === 3, 'sau đồng bộ: kênh máy đánh dấu đã có trên Socin, danh sách Socin kéo về');
    acc = await get('/api/cr/socin/accounts', P); ok(acc.j.accounts.some((a) => a.id === 'acc-tt' && a.adapter === 'socin') && acc.j.accounts.some((a) => a.id === 'yt:ch9'), 'ô chọn kênh: kênh Socin + kênh trên máy');
    // 5) bài YouTube qua Socin: gửi duyệt, đồng bộ trạng thái, Socin duyệt rồi thì S Creator tải video từ máy
    s1 = await post('/api/cr/schedule/send', { id, item: 'i2' }, P);
    ok(s1.s === 200 && S.posts.length === 1 && S.posts[0].platform === 'youtube' && S.posts[0].submit === true && S.posts[0].privacy === 'unlisted' && S.posts[0].video_size === 3000, 'YouTube qua Socin: gửi duyệt kèm thông tin video');
    sy = await post('/api/cr/ch/sync', { push: false }, P);
    ok(sy.s === 200 && S.started === 1 && S.uploaded[0] === 'vidLocal01' && sy.j.uploaded === 1, 'bài đã duyệt: xin phiên từ Socin, tải video từ máy, báo xong');
    const it2 = JSON.parse(fs.readFileSync(pf, 'utf8')).schedule.find((x) => x.id === 'i2');
    ok(it2.remote && it2.remote.status === 'processing' && it2.remote.url === 'https://youtu.be/vidLocal01', 'trạng thái bài trên Socin kéo về lịch đăng');
    sy = await post('/api/cr/ch/sync', { push: false }, P); ok(S.started === 1, 'không tải lại lần hai');
    ok(fs.readFileSync(path.join(__dirname, 'public', 'creator.html'), 'utf8').includes('/creator-ch.js'), 'giao diện nạp thẻ Kênh đăng qua API');
    // 6) một nền tảng nhiều kênh: mỗi kênh một lượt đăng riêng, bỏ mục trùng
    const mc = await post('/api/cr/project/save', { name: 'Nhiều kênh', concept: 'một video đăng lên nhiều kênh youtube', channels: [{ platform: 'youtube', accountId: 'yt:ch9', accountName: 'Kênh Máy', adapter: 'youtube' }, { platform: 'youtube', accountId: 'acc-yt', accountName: 'Kênh Socin', adapter: 'socin' }, { platform: 'youtube', accountId: 'yt:ch9', adapter: 'youtube' }, { platform: 'tiktok', accountId: 'acc-tt', adapter: 'socin' }] }, P);
    ok(mc.s === 200 && mc.j.project.channels.length === 3 && mc.j.project.channels.filter((c) => c.platform === 'youtube').length === 2, 'nhiều kênh YouTube trong một dự án, mục trùng bị bỏ');
    const mid = mc.j.project.id; const mf = path.join(WS, 'creator', 'projects', mid + '.json'); const mp = JSON.parse(fs.readFileSync(mf, 'utf8'));
    mp.script = { title: 'Mẹo', hook: 'h', scenes: [{ seconds: 3, narration: 'x' }], captions: { youtube: { title: 'Mẹo vốn', text: 'mô tả #meo', hashtags: [] }, tiktok: { title: 'Mẹo', text: 't', hashtags: [] } } }; fs.writeFileSync(mf, JSON.stringify(mp));
    const pl = await post('/api/cr/schedule/plan', { id: mid, startDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), hours: [9], gapMinutes: 10 }, P);
    const sch = (pl.j.project || {}).schedule || [];
    ok(pl.s === 200 && sch.length === 3 && new Set(sch.map((x) => x.accountId)).size === 3 && sch.filter((x) => x.platform === 'youtube').every((x) => x.title === 'Mẹo vốn'), 'lịch đăng: mỗi kênh một lượt, dùng chung gói đăng của nền tảng');
    ok(new Set(sch.map((x) => x.runAt)).size === 3, 'các kênh giãn giờ đăng theo khoảng cách đã chọn');
  } catch (e) { fail++; console.log('FAIL exception', e); }
  srv.kill(); google.close(); socin.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
}));
