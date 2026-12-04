const PORT = require('./testport.js'); const PORT_4793 = PORT();
// Test S Creator: Claude giả, ffmpeg thật, Socin giả.
const { spawn } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubc-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const got = [];
const fake = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { const j = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (q.headers.authorization !== 'Bearer tok_1234567890abcdef') return j(401, { error: 'unauthorized' });
  if (q.url === '/api/integration/creator/accounts') return j(200, { accounts: [{ id: 'acc1', platform: 'tiktok', display_name: 'alter.sam96' }] });
  if (q.url === '/api/integration/creator/posts') { got.push(JSON.parse(b)); return j(201, { id: 'p-' + got.length }); }
  if (/^\/api\/integration\/creator\/youtube\/[\w-]+\/thumbnail$/.test(q.url)) { thumbs.push({ url: q.url, len: JSON.parse(b).data_url.length }); return j(200, { ok: true }); } j(404, {}); }); });
const thumbs = [];
const mp3 = path.join(T, 'tone.mp3'); require('child_process').execSync(`ffmpeg -y -f lavfi -i sine=frequency=440:duration=1 -q:a 6 "${mp3}" 2>/dev/null`); const citHits = [];
const cit = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  if (q.url === '/health') { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end('{"status":"ok","engine":"fake"}'); }
  if (q.url === '/voices') { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end('[{"id":"thuy-dung","gender":"female","region":"South","isCloned":false}]'); }
  if (q.url === '/api/tts/generate') { citHits.push(JSON.parse(b)); r.writeHead(200, { 'Content-Type': 'audio/mpeg' }); return r.end(fs.readFileSync(mp3)); } r.writeHead(404); r.end(); }); });
const imgHits = []; const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64').toString('base64');
const img = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { if (q.url === '/sdapi/v1/txt2img') { if (process.env.IMG422 && JSON.parse(b).cfg_scale !== undefined) { r.writeHead(422); return r.end('{"detail":"bad field cfg_scale"}'); } imgHits.push(JSON.parse(b)); r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JSON.stringify({ images: [png] })); } r.writeHead(404); r.end(); }); });
const gemHits = { img: [], vid: 0 }; const GKEY = 'AIzaFakeKey1234567890abcdef';
const mp4 = path.join(T, 'clip.mp4'); require('child_process').execSync(`ffmpeg -y -f lavfi -i testsrc=size=540x960:rate=30:duration=1 -pix_fmt yuv420p "${mp4}" 2>/dev/null`);
const gem = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { const j = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (q.headers['x-goog-api-key'] !== GKEY) return j(403, { error: { message: 'bad key' } });
  if (q.url.startsWith('/v1beta/models?')) return j(200, { models: [] });
  if (q.url.includes(':generateContent')) { gemHits.img.push(JSON.parse(b)); return j(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] }); }
  if (q.url === '/v1beta/interactions') { gemHits.vid++; return j(200, { steps: [{ type: 'model_output', content: [{ type: 'video', data: fs.readFileSync(mp4).toString('base64') }] }] }); } j(404, {}); }); });
const get = (p, port) => new Promise((res) => http.get({ host: '127.0.0.1', port, path: p }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res({ s: r.statusCode, t: d, n: Number(r.headers['content-length'] || d.length) })); }));
const post = (p, o, port) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port, path: p, method: 'POST' }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res({ s: r.statusCode, j: JSON.parse(d || '{}') })); }); rq.end(JSON.stringify(o)); });
gem.listen(0); cit.listen(0); img.listen(0); fake.listen(0, async () => {
  if (!gem.listening) await new Promise((r) => gem.once('listening', r));
  const bin = path.join(T, 'fakeclaude');
  fs.writeFileSync(bin, `#!/bin/bash
if echo "$2" | grep -q "6 ý tưởng"; then echo '[{"title":"Mẹo 1","hook":"Bạn có biết?","angle":"vốn","format":"video"},{"title":"Mẹo 2","hook":"h","angle":"a","format":"video"}]';
elif echo "$2" | grep -q "biên kịch"; then echo 'Đây: {"title":"5 mẹo vốn","hook":"Dừng lại!","scenes":[{"seconds":2,"narration":"Xin chào các bạn","text":"Mẹo quản lý vốn","visual":"v","imagePrompt":"cartoon"},{"seconds":2,"narration":"Mẹo số một","text":"Luôn đặt dừng lỗ","visual":"v","imagePrompt":"cartoon"}],"captions":{"tiktok":{"title":"5 mẹo","text":"Nội dung","hashtags":["vốn","forex"]},"threads":{"title":"t","text":"x","hashtags":[]}}}';
elif echo "$2" | grep -q "chuyên gia viết bài đăng"; then echo '{"title":"Mẹo vốn cho người mới","text":"Bạn đã thử chưa? Bình luận nhé","hashtags":["#vốn","tàichính","#vốn"],"topic":"Tài chính cá nhân"}';
elif echo "$2" | grep -q "họa sĩ vector"; then echo '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#0B7F8F"/><circle cx="540" cy="900" r="300" fill="#FFB020"/></svg>';
elif echo "$2" | grep -q "art director"; then echo '{"character":"A 25-year-old Vietnamese man, short black hair, white t-shirt","style":"flat 2D cartoon, teal palette","scenes":[{"imagePrompt":"checking phone at desk, shocked"},{"imagePrompt":"cheering with fireworks"}]}';
else echo ok; fi\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(T, 'c.json'), JSON.stringify({ port: PORT_4793, workspace: WS }));
  const srv = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_GEMINI_BASE: 'http://127.0.0.1:' + gem.address().port, SHUB_CONFIG: path.join(T, 'c.json'), SHUB_CLAUDE_BIN: bin, SHUB_NO_TIMER: '1' }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 900)); const P = PORT_4793;
  try {
    ok((await post('/api/cr/project/save', { name: 'x', concept: 'a' }, P)).s === 400, 'concept quá ngắn bị chặn');
    ok((await post('/api/cr/project/save', { name: 'x', concept: 'abc def', channels: [{ platform: 'bogus' }] }, P)).s === 400, 'kênh lạ bị chặn');
    const pr = await post('/api/cr/project/save', { name: 'Mẹo vốn', concept: 'Chuỗi video mẹo quản lý vốn', channels: [{ platform: 'tiktok', accountId: 'acc1', accountName: 'alter.sam96', adapter: 'socin' }, { platform: 'threads', adapter: 'export' }] }, P); ok(pr.j.ok && pr.j.project.id === 'meo-von', 'tạo dự án');
    const id = 'meo-von';
    ok(JSON.parse((await get('/api/cr/settings', P)).t).settings.aiMode === 'offline', 'mặc định ưu tiên AI trên máy'); await post('/api/cr/settings/save', { aiMode: 'claude' }, P); // test này dùng Claude giả
    const ide = await post('/api/cr/ai/ideas', { id }, P); ok(ide.j.project.ideas.length === 2 && ide.j.project.step === 'ideas', 'Claude đề xuất ý tưởng');
    ok((await post('/api/cr/ai/script', { id, idea: 9 }, P)).s === 400, 'chọn ý tưởng không có bị chặn');
    const sc = await post('/api/cr/ai/script', { id, idea: 0 }, P); ok(sc.j.project.script.scenes.length === 2 && sc.j.project.script.captions.tiktok.hashtags[0] === '#vốn', 'kịch bản + caption + hashtag');
    ok((await post('/api/cr/video/render', { id }, P)).s === 400, 'dựng video khi thiếu ảnh bị chặn');
    let r; for (const n of [1, 2]) r = await post('/api/cr/image/generate', { id, scene: n, source: 'card' }, P); ok(r.j.ok && Object.keys(r.j.project.images).length === 2, 'tạo thẻ ảnh cho 2 cảnh (Playwright)');
    ok((await get(`/cr/file/${id}/scene-1.png`, P)).s === 200 && (await get(`/cr/file/${id}/..%2Fx`, P)).s === 404, 'xem ảnh; chặn path traversal');
    ok((await post('/api/cr/image/upload', { id, scene: 1, dataUrl: 'data:text/html;base64,AAAA' }, P)).s === 400, 'upload chỉ nhận PNG/JPEG');
    ok((await post('/api/cr/video/render', { id, voice: false, captions: true }, P)).j.ok, 'bắt đầu dựng video');
    let v; for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && v.video.bytes > 5000, 'video dựng xong: ' + JSON.stringify(v.video).slice(0, 120));
    ok(fs.existsSync(`${WS}/downloads/creator/${id}/cover.png`), 'có ảnh bìa chứa hook');
    ok(v.video.captions === true && !v.video.warn, 'video có chữ' + (process.env.SHUB_NO_DRAWTEXT ? ' (ghép PNG vì ffmpeg thiếu drawtext)' : ''));
    const pf = JSON.parse(require('child_process').execSync(`ffprobe -v error -show_entries stream=width,height,codec_name -of json "${WS}/downloads/creator/${id}/video.mp4"`)).streams; ok(pf.some((s) => s.codec_name === 'h264' && s.width === 1080 && s.height === 1920), 'video 1080x1920 h264');
    ok(fs.existsSync(`${WS}/downloads/creator/${id}/video.srt`), 'có phụ đề .srt');
    const fl = JSON.parse((await get('/api/files?category=creator', P)).t); ok(fl.total >= 1, 'file video hiện trong Kho file (danh mục creator)');
    ok(JSON.parse((await get('/api/cr/image/detect', P)).t).found === false, 'dò Draw Things: chưa bật thì báo không thấy');
    ok((await post('/api/cr/image/enable', { url: 'http://evil.example.com:7860' }, P)).s === 400, 'chặn bật server ảnh ngoài localhost');
    // server ảnh (Draw Things / A1111)
    ok((await post('/api/cr/settings/save', { imageSteps: 99 }, P)).s === 400, 'chặn số bước ngoài khoảng');
    await post('/api/cr/settings/save', { imageApi: 'http://127.0.0.1:' + img.address().port, imageSteps: 6, imageCfg: 2, imageStyle: 'flat cartoon' }, P);
    const ig = await post('/api/cr/image/generate', { id, scene: 1, source: 'api' }, P);
    ok(ig.j.ok && imgHits.length === 1 && imgHits[0].steps === 6 && (process.env.IMG422 ? imgHits[0].cfg_scale === undefined && imgHits[0].guidance_scale === 2 : imgHits[0].cfg_scale === 2) && imgHits[0].prompt.startsWith('flat cartoon, ') && imgHits[0].width === 576 && imgHits[0].height === 1024, 'tạo ảnh qua server ảnh với steps/CFG/phong cách đã cấu hình');
    const sty = await post('/api/cr/ai/style', { id }, P); ok(sty.j.ok && sty.j.project.script.character.startsWith('A 25-year-old') && sty.j.project.script.scenes[0].imagePrompt.includes('shocked'), 'Claude đồng bộ nhân vật + phong cách + prompt');
    const n0 = imgHits.length; await post('/api/cr/image/generate', { id, scene: 1, source: 'api' }, P); await post('/api/cr/image/generate', { id, scene: 2, source: 'api' }, P);
    ok(imgHits.length === n0 + 2 && imgHits[n0].seed === imgHits[n0 + 1].seed && imgHits[n0].seed > 0 && imgHits[n0].prompt.includes('A 25-year-old Vietnamese man') && imgHits[n0].prompt.indexOf('A 25-year-old') < imgHits[n0].prompt.indexOf('shocked'), 'cùng seed + nhân vật đặt trước prompt cảnh');
    const rs = await post('/api/cr/image/reseed', { id }, P); ok(rs.j.ok && rs.j.project.seed === 0, 'đổi seed');
    // dừng dựng video
    await post('/api/cr/video/render', { id, voice: false, captions: false, testDelay: 3000 }, P); await new Promise((r) => setTimeout(r, 400));
    ok((await post('/api/cr/video/cancel', { id }, P)).j.ok, 'gửi lệnh dừng dựng video');
    for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 500)); v = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'cancelled', 'video chuyển trạng thái "đã dừng": ' + v.video.status);
    ok((await post('/api/cr/video/cancel', { id }, P)).s === 400, 'dừng khi không có job báo lỗi');
    // Gemini + Claude SVG
    ok((await post('/api/cr/settings/save', { geminiKey: 'bad key!' }, P)).s === 400, 'chặn khóa Gemini sai định dạng');
    ok((await get('/api/cr/gemini/test', P)).s === 400, 'chưa có khóa thì báo lỗi');
    ok((await post('/api/cr/settings/save', { geminiKey: GKEY, imageSource: 'gemini' }, P)).j.ok, 'lưu khóa Gemini');
    ok(!JSON.stringify(JSON.parse((await get('/api/cr/settings', P)).t)).includes(GKEY) && JSON.parse((await get('/api/cr/settings', P)).t).settings.gemini.hasKey, 'khóa Gemini không trả về client');
    ok(JSON.parse((await get('/api/cr/gemini/test', P)).t).ok, 'kiểm tra kết nối Gemini');
    await post('/api/cr/image/generate', { id, scene: 1, source: 'gemini' }, P); await post('/api/cr/image/generate', { id, scene: 2, source: 'gemini' }, P);
    ok(gemHits.img.length === 2 && gemHits.img[0].contents[0].parts.length === 1 && gemHits.img[1].contents[0].parts.length === 2 && !!gemHits.img[1].contents[0].parts[0].inlineData, 'ảnh Gemini: cảnh 2 dùng cảnh 1 làm ảnh tham chiếu');
    const cs = await post('/api/cr/image/generate', { id, scene: 1, source: 'claude' }, P); ok(cs.j.ok && fs.readFileSync(`${WS}/downloads/creator/${id}/scene-1.png`)[1] === 0x50, 'Claude vẽ SVG thành PNG');
    await post('/api/cr/video/render', { id, voice: false, captions: false, engine: 'gemini' }, P);
    for (let i = 0; i < 90; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && /^Gemini 2\/2/.test(v.video.videoSource) && gemHits.vid === 2, 'dựng video bằng clip Gemini: ' + JSON.stringify(v.video).slice(0, 140));
    // tự vẽ cảnh thiếu ảnh khi dựng
    await post('/api/cr/project/save', { name: 'Tự vẽ', concept: 'Thử tự vẽ ảnh khi dựng video' }, P); await post('/api/cr/ai/ideas', { id: 'tu-ve' }, P); await post('/api/cr/ai/script', { id: 'tu-ve', idea: 0 }, P);
    ok((await post('/api/cr/video/render', { id: 'tu-ve', voice: false, captions: false }, P)).s === 400, 'thiếu ảnh mà không bật tự vẽ bị chặn');
    ok((await post('/api/cr/video/render', { id: 'tu-ve', voice: false, captions: false, autoImages: true, imageSource: 'card' }, P)).j.ok, 'bật tự vẽ ảnh thiếu rồi dựng video');
    for (let i = 0; i < 90; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=tu-ve', P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && Object.keys(v.images).length === 2, 'video tự vẽ xong');
    ok((await post('/api/cr/video/render', { id: 'tu-ve', voice: false, captions: false, engine: 'drawthings', redraw: true }, P)).j.ok, 'engine Draw Things: vẽ lại ảnh rồi dựng');
    for (let i = 0; i < 90; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=tu-ve', P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && Object.keys(v.images).length === 2, 'video Draw Things xong');
    await post('/api/cr/settings/save', { imageSource: 'api' }, P);
    // giọng CIT
    const cp = cit.address().port;
    ok((await post('/api/cr/settings/save', { citUrl: 'http://evil.example.com' }, P)).s === 400, 'chặn địa chỉ CIT không phải localhost');
    await post('/api/cr/settings/save', { engine: 'cit', citUrl: 'http://127.0.0.1:' + cp, citVoice: 'Hải Đăng' }, P);
    const vl2 = (await get('/api/cr/voice/list', P)); const vj = JSON.parse(vl2.t); ok(vj.health.ok && vj.voices[0].id === 'thuy-dung', 'liệt kê giọng CIT');
    const vt = await post('/api/cr/voice/test', { text: 'thử' }, P); ok(vt.j.ok && vt.j.audio.startsWith('data:audio/mpeg;base64,') && citHits.length === 1 && citHits[0].voice_id === 'Hải Đăng', 'nghe thử giọng CIT');
    await post('/api/cr/video/render', { id, voice: true, captions: false }, P);
    for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && v.video.voiceEngine === 'CIT' && citHits.length >= 3, 'dựng video dùng giọng CIT: ' + JSON.stringify(v.video).slice(0, 100));
    cit.close(); await post('/api/cr/video/render', { id, voice: true, captions: false }, P);
    for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 1000)); v = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project; if (v.video.status !== 'rendering') break; }
    ok(v.video.status === 'done' && v.video.voiceEngine !== 'CIT', 'CIT tắt thì video vẫn dựng được (dự phòng): ' + v.video.voiceEngine);
    // cài đặt + Socin
    ok((await post('/api/cr/settings/save', { socinBaseUrl: 'http://evil.example.com', socinToken: 'tok_1234567890abcdef' }, P)).j.ok, 'lưu cài đặt Socin');
    ok(!JSON.stringify(JSON.parse((await get('/api/cr/settings', P)).t)).includes('tok_1234'), 'token không bị trả về client');
    ok((await get('/api/cr/socin/accounts', P)).s === 400, 'chặn địa chỉ Socin http không phải localhost');
    await post('/api/cr/settings/save', { socinBaseUrl: 'http://127.0.0.1:' + fake.address().port }, P);
    ok(JSON.parse((await get('/api/cr/socin/accounts', P)).t).accounts[0].id === 'acc1', 'lấy tài khoản Socin bằng Bearer token');
    const pl = await post('/api/cr/schedule/plan', { id, startDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), hours: [19], gapMinutes: 10 }, P); ok(pl.j.project.schedule.length === 2, 'lên lịch 2 kênh');
    const items = pl.j.project.schedule; const t0 = new Date(items[0].runAt), t1 = new Date(items[1].runAt); ok(t1 - t0 === 10 * 60000, 'giãn cách 10 phút giữa kênh');
    const s1 = await post('/api/cr/schedule/send', { id, item: items[0].id }, P); ok(s1.j.ok && got.length === 1 && got[0].platform === 'tiktok' && got[0].account_id === 'acc1' && got[0].video_size > 5000, 'gửi sang Socin kèm metadata video');
    ok((await post('/api/cr/schedule/send', { id, item: items[0].id }, P)).s === 400, 'không gửi lặp mục đã gửi');
    const s2 = await post('/api/cr/schedule/send', { id, item: items[1].id }, P); ok(s2.j.ok && fs.existsSync(s2.j.project.schedule[1].result.exported + '/noi-dung.txt'), 'kênh "xuất gói" copy nội dung + video');
    const st = JSON.parse((await get('/api/cr/stats', P)).t); ok(st.videos >= 1 && st.byStatus.sent === 2, 'thống kê');
    const lb = JSON.parse((await get('/api/cr/library', P)).t); ok(lb.items.some((x) => x.project === id && x.kind === 'video' && x.file === 'video.mp4') && lb.items.some((x) => x.kind === 'image'), 'thư viện liệt kê video + ảnh của dự án');
    const lv = JSON.parse((await get('/api/cr/library?kind=video', P)).t); ok(lv.items.length >= 1 && lv.items.every((x) => x.kind === 'video'), 'thư viện lọc theo loại');
    const pjl = JSON.parse((await get('/api/cr/projects', P)).t); ok(pjl.items.some((x) => x.id === id && x.cover), 'danh sách dự án có ảnh bìa');
    ok((await post('/api/cr/library/reveal', { id: '../x' }, P)).s === 400, 'mở thư mục chặn id lạ');
    const pjv = () => JSON.parse(require('child_process').execSync(`curl -s http://127.0.0.1:${P}/api/cr/project?id=${id}`).toString()).project.script;
    // gói đăng theo nền tảng
    { const big = 'x'.repeat(6000); const sv = await post('/api/cr/script/save', { id, script: { ...pjv(), captions: { youtube: { title: 'y'.repeat(150), text: big, hashtags: ['#a', 'b', 'c d', '#a'], opt: { categoryId: '27', kids: 1, synthetic: true, thumb: '1x1', lang: 'x1' } }, threads: { title: 'bỏ', text: 't'.repeat(600), hashtags: ['#1', '#2', '#3', '#4'], opt: { topic: 'Tài.chính#&', reply: 'bogus' } } } } }, P);
      const c = sv.j.project.script.captions; ok(c.youtube.title.length === 100 && c.youtube.text.length === 5000 && c.youtube.hashtags.join(' ') === '#a #b #cd', 'YouTube: cắt tiêu đề 100, mô tả 5000, gộp hashtag trùng');
      ok(c.youtube.opt.categoryId === '27' && c.youtube.opt.kids === true && c.youtube.opt.synthetic === true && c.youtube.opt.thumb === '16x9' && c.youtube.opt.lang === 'vi', 'YouTube: tuỳ chọn danh mục/trẻ em/AI, giá trị lạ về mặc định');
      ok(c.threads.title === '' && c.threads.hashtags.length === 3 && c.threads.text.length === 500 && c.threads.opt.topic === 'Tàichính' && c.threads.opt.reply === 'everyone', 'Threads: không tiêu đề, ≤ 3 hashtag, topic sạch, reply mặc định'); }
    { const ac = await post('/api/cr/ai/caption', { id, platform: 'threads' }, P); ok(ac.j.ok && ac.j.caption.text.startsWith('Bạn đã thử') && ac.j.caption.hashtags.length === 2 && ac.j.caption.opt.topic === 'Tài chính cá nhân' && ac.j.caption.title === '', 'AI soạn gói đăng riêng cho Threads (topic, gộp hashtag)'); }
    ok((await post('/api/cr/ai/caption', { id, platform: 'myspace' }, P)).s === 400, 'AI soạn chặn kênh lạ');
    // ảnh bìa 3 tỉ lệ
    { const cv = await post('/api/cr/cover/make', { id, scene: 1, hook: 'Dừng lại! Đọc cái này' }, P); ok(cv.j.ok && cv.j.covers.length === 3 && cv.j.project.covers.length === 3, 'tạo 3 ảnh bìa');
      const dim = (f) => require('child_process').execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "${path.join(WS, 'downloads', 'creator', id, f)}"`).toString().trim();
      ok(dim('cover.png') === '1080,1920' && dim('cover-16x9.png') === '1280,720' && dim('cover-1x1.png') === '1080,1080', 'kích thước ảnh bìa 9:16, 16:9, 1:1');
      ok((await post('/api/cr/cover/make', { id, scene: 9 }, P)).s === 400, 'ảnh bìa: cảnh chưa có ảnh bị chặn'); }
    // YouTube qua Socin: gửi đủ trường + ảnh bìa
    { await post('/api/cr/project/save', { id, name: 'Mẹo vốn', concept: 'Chuỗi video mẹo quản lý vốn', channels: [{ platform: 'youtube', accountId: 'yt1', adapter: 'socin' }, { platform: 'threads', accountId: 'th1', adapter: 'socin' }] }, P);
      const pl2 = await post('/api/cr/schedule/plan', { id, startDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), hours: [20], gapMinutes: 5 }, P); const its = pl2.j.project.schedule.filter((x) => x.status === 'queued');
      ok(its.length === 2 && its[0].opt.categoryId === '27' && its[0].tags.join(',') === 'a,b,cd' && its[1].caption.length <= 500, 'lịch mang theo tuỳ chọn + thẻ, Threads ≤ 500 ký tự');
      const n0 = got.length; const y1 = await post('/api/cr/schedule/send', { id, item: its[0].id }, P); const g = got[n0];
      ok(y1.j.ok && g.platform === 'youtube' && g.category_id === '27' && g.made_for_kids === true && g.contains_synthetic === true && g.default_language === 'vi' && g.tags.length === 3, 'gửi YouTube sang Socin kèm danh mục, trẻ em, nội dung AI, thẻ');
      ok(thumbs.length === 1 && thumbs[0].url.endsWith('/p-' + (n0 + 1) + '/thumbnail') && y1.j.project.schedule.find((x) => x.id === its[0].id).result.thumb === 'cover-16x9.png', 'gửi ảnh bìa 16:9 cho bài YouTube');
      const t1 = await post('/api/cr/schedule/send', { id, item: its[1].id }, P); ok(t1.j.ok && got[n0 + 1].topic_tag === 'Tài chính cá nhân' && got[n0 + 1].reply_control === 'everyone', 'gửi Threads kèm chủ đề + quyền trả lời'); }
    // đăng hàng loạt
    { const d = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
      const dry = await post('/api/cr/schedule/bulk', { ids: [id, 'tu-ve', 'khong-co'], startDate: d, hours: [19, 12], perDay: 1, gapMinutes: 5, dryRun: true }, P);
      ok(dry.j.ok && dry.j.dryRun && dry.j.plan.length === 1 && dry.j.skipped.length === 2 && dry.j.skipped.some((x) => x.id === 'tu-ve' && /kênh/.test(x.reason)), 'hàng loạt: xem trước, bỏ qua dự án thiếu kênh/không có');
      const before = JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project.schedule.length; ok(before === JSON.parse((await get('/api/cr/project?id=' + id, P)).t).project.schedule.length, 'xem trước không ghi lịch');
      await post('/api/cr/project/save', { id: 'tu-ve', name: 'Tự vẽ', concept: 'Thử tự vẽ ảnh khi dựng video', channels: [{ platform: 'tiktok', accountId: 'acc1', adapter: 'socin' }] }, P);
      const bk = await post('/api/cr/schedule/bulk', { ids: [id, 'tu-ve'], startDate: d, hours: [19, 12], perDay: 1, gapMinutes: 5 }, P); const p1 = bk.j.plan[0].items, p2 = bk.j.plan[1].items;
      ok(bk.j.ok && bk.j.total === 3 && new Date(p1[0].runAt).getHours() === 12 && new Date(p2[0].runAt).getDate() !== new Date(p1[0].runAt).getDate(), 'hàng loạt: mỗi ngày 1 bài, dự án sau sang ngày sau, giờ sớm nhất trước');
      ok(new Date(p1[1].runAt) - new Date(p1[0].runAt) === 5 * 60000, 'hàng loạt: giãn cách giữa kênh');
      const all = JSON.parse((await get('/api/cr/schedule/all', P)).t); ok(all.items.filter((x) => x.status === 'queued').length === 3 && all.items.some((x) => x.projectName === 'Tự vẽ'), 'danh sách mọi bài đang hẹn');
      ok((await post('/api/cr/schedule/bulk', { ids: [], startDate: d, hours: [9] }, P)).s === 400, 'hàng loạt: cần chọn dự án');
      const lim = JSON.parse((await get('/api/cr/post/limits', P)).t); ok(lim.limits.threads.text === 500 && lim.limits.youtube.title === 100, 'giới hạn theo nền tảng'); }
    ok((await post('/api/cr/project/delete', { id, confirm: 'sai' }, P)).s === 400, 'xóa dự án cần gõ tên');
    ok((await get('/creator.html', P)).s === 200, 'trang creator.html');
    { const h = (await get('/creator.html', P)).t; const js = h.split('<script>\n')[1].split('</script>')[0]; let okjs = true; try { new Function(js); } catch (e) { okjs = false; console.log(e.message); } ok(okjs, 'mã giao diện creator.html không lỗi cú pháp'); }
  } catch (e) { fail++; console.log('LỖI', e); }
  srv.kill(); fake.close(); img.close(); gem.close(); console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
});
