// Test ngữ cảnh dự án kiểu Claude (hướng dẫn, trí nhớ, tệp, artifacts), luồng chạy song song và việc định kỳ của Socin Studio.
// Chạy module thật (socinai + socinflow + socinproject + socinthreads) với model giả có gọi lệnh. Không cần mạng, không cần Ollama.
const fs = require('fs'); const os = require('os'); const path = require('path');
const P = require('./public/projcore.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubproj-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { for (let i = 0; i < ms / 50; i++) { const v = fn(); if (v) return v; await sleep(50); } return fn(); };

// ---- lõi thuần ----
{
  const text = '# Quy trình triển khai\nB1 kiểm tra vps_status.\n\n# Khách hàng\nCông ty Hoa Sen dùng gói VPS 4GB ở Singapore, gia hạn ngày 5 hằng tháng.\n\n# Giọng văn\nNgắn gọn, xưng mình.';
  const chunks = P.chunk(text, 80).map((t, i) => ({ fileId: 'f1', name: 'khach.md', i, text: t }));
  const hits = P.search(P.buildIndex(chunks), 'khách Hoa Sen gia hạn khi nào?', 2);
  ok(hits.length && /Hoa Sen/.test(hits[0].text), 'tìm đoạn liên quan trong tệp (không dấu, BM25)');
  const proj = P.cleanProject({ id: 'p1', name: 'VPS khách', instructions: 'Luôn kiểm tra trước khi triển khai.', memory: [{ text: 'Lucid thích báo cáo dạng gạch đầu dòng', by: 'ai' }, { text: 'Server chính tên sg-1', pinned: true }], files: [{ id: 'f1', name: 'khach.md' }], artifacts: [{ id: 'a1', title: 'Kế hoạch', kind: 'markdown', version: 3 }] });
  const big = P.contextText({ project: proj, hits, budget: 'large' });
  const small = P.contextText({ project: { ...proj, instructions: 'x'.repeat(3000) }, hits, budget: 'small' });
  ok(/Hướng dẫn/.test(big) && /sg-1/.test(big) && /Hoa Sen/.test(big) && /khach\.md/.test(big) && /a1 v3/.test(big), 'ngữ cảnh gồm hướng dẫn, trí nhớ, đoạn tệp, danh mục artifact');
  ok(big.indexOf('sg-1') < big.indexOf('gạch đầu dòng'), 'trí nhớ ghim đứng trước');
  ok(small.length <= P.LIMITS.budget.small && big.length <= P.LIMITS.budget.large, 'ngữ cảnh nằm trong ngân sách (model nhỏ ≤ ' + P.LIMITS.budget.small + ' ký tự)');
  ok(P.contextParts(big).map((x) => x.name).includes('Trí nhớ dự án'), 'chia phần ngữ cảnh để hiển thị');
  // máy trạm lớn (ngữ cảnh 64K): hướng dẫn dài, nhiều trí nhớ và nhiều đoạn tệp hơn; máy nhỏ giữ như cũ
  ok(P.budgetForCtx(16384) === 'small' && P.budgetForCtx(32768) === 'mid' && P.budgetForCtx(65536) === 'big' && P.budgetForCtx(131072) === 'big' && P.budgetForCtx(0) === 'small', 'ngân sách theo ngữ cảnh model trên máy (16K gọn, 32K vừa, 64K+ lớn)');
  ok(P.LIMITS.budget.small === 2400 && P.LIMITS.budget.large === 3800, 'máy nhỏ và AI Socin giữ ngân sách cũ');
  const longProj = { ...proj, instructions: 'Quy tắc. '.repeat(400), memory: P.cleanMemory(Array.from({ length: 40 }, (_, i) => ({ text: `Điều cần nhớ số ${i} về dự án VPS khách hàng` }))) };
  const manyHits = Array.from({ length: 8 }, (_, i) => ({ name: 'tai-lieu.md', cite: `tai-lieu.md §${i + 1}`, text: `Đoạn ${i + 1}: ` + 'nội dung chi tiết về quy trình. '.repeat(60) }));
  const cSmall = P.contextText({ project: longProj, hits: manyHits, budget: 'small' });
  const cBig = P.contextText({ project: longProj, hits: manyHits, budget: 'big' });
  const nHits = (t) => (t.match(/\[tai-lieu\.md §\d+\]/g) || []).length;
  ok(cBig.length <= P.LIMITS.budget.big && cBig.length > cSmall.length * 3 && nHits(cBig) > nHits(cSmall) && (cBig.match(/Điều cần nhớ/g) || []).length > (cSmall.match(/Điều cần nhớ/g) || []).length, `máy lớn nhận nhiều ngữ cảnh hơn (${cBig.length} so với ${cSmall.length} ký tự, ${nHits(cBig)} so với ${nHits(cSmall)} đoạn tệp)`);
  ok(P.contextText({ project: longProj, hits: manyHits, budget: 'lạ' }) === P.contextText({ project: longProj, hits: manyHits, budget: 'large' }), 'ngân sách lạ → mặc định large');
  let m = P.applyMemory([], { action: 'add', text: 'Dùng múi giờ Việt Nam' });
  ok(m.changed && m.memory.length === 1, 'trí nhớ: thêm');
  ok(!P.applyMemory(m.memory, { action: 'add', text: 'dùng múi giờ việt nam' }).changed, 'trí nhớ: không ghi trùng');
  m = P.applyMemory(m.memory, { action: 'update', match: 'múi giờ', text: 'Dùng giờ GMT+7' });
  ok(m.changed && m.memory[0].text === 'Dùng giờ GMT+7', 'trí nhớ: sửa theo đoạn chữ');
  ok(P.applyMemory(m.memory, { action: 'remove', id: m.memory[0].id }).memory.length === 0, 'trí nhớ: xoá');
  ok(P.guessKind('<!doctype html><html></html>') === 'html' && P.guessKind('# Tiêu đề\n- a') === 'markdown' && P.guessKind('<svg viewBox="0 0 1 1"></svg>') === 'svg', 'đoán loại artifact');
  ok(P.editContent('a b c', { old: 'b', new: 'B' }).content === 'a B c' && !P.editContent('a a', { old: 'a', new: 'x' }).ok, 'sửa artifact theo đoạn (phải đúng một lần)');
  ok(P.lineDiff('a\nb\nc', 'a\nB\nc').filter((x) => x.t !== ' ').length === 2, 'so khác biệt phiên bản theo dòng');
  const ths = [{ id: 't1', title: 'Kiểm thử repo shub', task: 'Chạy test repo shub, báo lỗi', status: 'done', updatedAt: Date.now() }, { id: 't2', title: 'Soạn bài TikTok', task: 'Soạn bài nháp TikTok giới thiệu Socin Studio', status: 'working', updatedAt: Date.now() }];
  ok(P.routeMessage('bài tiktok thêm hashtag Socin giúp mình', ths)?.id === 't2', 'nhận diện luồng theo từ khoá');
  ok(P.routeMessage('@kiểm thử repo shub chạy lại', ths)?.score === 1, 'gọi đích danh luồng bằng @tên');
  ok(P.routeMessage('thời tiết hôm nay thế nào', ths) === null, 'câu không liên quan ở lại khung chính');
  const at = new Date(2026, 10, 28, 7, 30).getTime(); // thứ 7, 28/11/2026 07:30
  const d = (w) => new Date(P.nextRun(w, at));
  ok(d({ kind: 'daily', time: '08:00' }).getHours() === 8 && d({ kind: 'daily', time: '08:00' }).getDate() === 28, 'lịch hằng ngày: hôm nay 8:00');
  ok(d({ kind: 'daily', time: '07:00' }).getDate() === 29, 'lịch hằng ngày đã qua giờ: sang ngày mai');
  ok(d({ kind: 'weekly', time: '09:30', days: [1, 5] }).getDay() === 1 && d({ kind: 'weekly', time: '09:30', days: [1, 5] }).getDate() === 30, 'lịch hằng tuần: thứ 2 tới');
  ok(d({ kind: 'hourly', minute: 15 }).getMinutes() === 15 && d({ kind: 'hourly', minute: 15 }).getHours() === 8, 'lịch mỗi giờ');
  ok(d({ kind: 'cron', cron: '0 9 * * 1-5' }).getDay() === 1 && d({ kind: 'cron', cron: '0 9 * * 1-5' }).getHours() === 9, 'cron ngày làm việc 9:00');
  ok(P.parseCron('61 * * * *') === null, 'cron sai bị từ chối');
  ok(P.parseWhen('8h sáng hằng ngày').time === '08:00' && P.parseWhen('thứ 2 và thứ 6 lúc 9:30').days.join() === '1,5' && P.parseWhen('mỗi 30 phút').every === 30 && P.parseWhen('5h chiều').time === '17:00', 'hiểu lịch bằng tiếng Việt');
  ok(/Hằng ngày lúc 08:00/.test(P.describeWhen({ kind: 'daily', time: '08:00' })), 'mô tả lịch tiếng Việt');
}

// ---- module thật ----
(async () => {
  const json = (res, code, obj) => { res.code = code; res.body = obj; };
  const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
  const ai = require('./socinai')({ WS, cfg: { port: 1 }, json, body, ROOT: __dirname, fetchImpl: async () => { throw new Error('offline'); } });
  const flow = require('./socinflow')({ WS, json, body, ai, tickMs: 0 });
  // Ollama giả cho embedding: các từ đồng nghĩa (gia hạn / renew / hết hạn) chung một chiều → tìm theo nghĩa khác ngôn ngữ vẫn trúng
  const DIMS = [['gia', 'han', 'renew', 'renewal', 'expire', 'expiry'], ['vps', 'server', 'may', 'chu'], ['singapore', 'sg'], ['khach', 'customer', 'client'], ['trien', 'khai', 'deploy'], ['sao', 'luu', 'backup']];
  let embedCalls = 0; let embedDelay = 0;
  const fakeOllama = async (url, o) => {
    if (!/\/api\/embed$/.test(url)) throw new Error('fetch failed');
    embedCalls++; if (embedDelay) await new Promise((r) => setTimeout(r, embedDelay));
    const input = JSON.parse(o.body).input;
    const vec = (t) => { const w = P.tokens(t); return DIMS.map((d) => w.filter((x) => d.includes(x)).length + 0.01); };
    return { ok: true, status: 200, json: async () => ({ embeddings: input.map(vec) }) };
  };
  const proj = require('./socinproject')({ WS, json, ai, fetchImpl: fakeOllama });
  ai.proj = proj; ai.projectContext = proj.contextFor;
  // model giả: theo kịch bản trong câu cuối của người dùng
  const seenCtx = [];
  ai.ask = async ({ messages, context }) => {
    seenCtx.push(context);
    const last = messages[messages.length - 1];
    if (last.role === 'user' && last.content.some((b) => b.type === 'tool_result')) return { ok: true, engine: 'device', content: [{ type: 'text', text: 'Xong: đã làm ' + last.content.filter((b) => b.type === 'tool_result').length + ' lệnh.' }] };
    const q = last.content.map((b) => b.text || '').join(' ');
    if (/viết kế hoạch/.test(q)) return { ok: true, engine: 'device', content: [{ type: 'tool_use', id: 'u1', name: 'artifact_create', input: { title: 'Kế hoạch tuần', content: '# Kế hoạch\n- Thứ 2: triển khai' } }] };
    if (/cần duyệt/.test(q)) return { ok: true, engine: 'device', content: [{ type: 'tool_use', id: 'u2', name: 'vps_backup', input: { server: 'sg-1' } }, { type: 'tool_use', id: 'u3', name: 'project_memory', input: { action: 'add', text: 'Báo cáo gửi lúc 17h' } }] };
    if (/lâu/.test(q)) { await sleep(300); return { ok: true, engine: 'device', content: [{ type: 'text', text: 'Đã chạy lâu xong.' }] }; }
    return { ok: true, engine: 'device', content: [{ type: 'text', text: 'Trả lời: ' + q.slice(0, 40) }] };
  };
  ai.budget = () => 'small';
  const threads = require('./socinthreads')({ WS, json, body, ai, proj, flow, tickMs: 0, maxParallel: 2 });
  const call = async (r, b, method = b === undefined ? 'GET' : 'POST') => { const res = {}; const u = new URL('http://x' + r); const req = { method, on() {}, headers: {} }; if (method === 'POST') { const s = JSON.stringify(b); req.on = (ev, fn) => { if (ev === 'data') fn(Buffer.from(s)); if (ev === 'end') fn(); }; } (await proj(req, res, u)) || (await threads(req, res, u)); return res.body; };

  // dự án (trang Dự án lưu cả danh sách, có ghi chú bản cũ → chuyển thành tệp)
  const saveBrowser = (list) => proj.saveFromBrowser(list);
  saveBrowser([{ id: 'p1', name: 'VPS khách', icon: '🖥', instructions: 'Luôn kiểm tra trước khi triển khai.', notes: [{ title: 'Quy trình', text: 'B1 kiểm tra vps_status. B2 sao lưu. B3 triển khai.' }] }]);
  let p = proj.get('p1');
  ok(p.files.length === 1 && p.files[0].name === 'Quy trình.md' && !p.notes.length, 'tài liệu bản cũ chuyển thành tệp dự án');
  proj.addFile('p1', 'khach.md', '# Khách hàng\nCông ty Hoa Sen dùng gói VPS 4GB ở Singapore, gia hạn ngày 5 hằng tháng.');
  const ctx = await proj.contextFor('p1', 'Hoa Sen gia hạn ngày nào?', { budget: 'small' });
  ok(/Hoa Sen/.test(ctx.text) && /Luôn kiểm tra/.test(ctx.text) && ctx.text.length <= P.LIMITS.budget.small, 'ngữ cảnh dự án lấy đúng đoạn tệp khớp câu hỏi, gọn cho model nhỏ');
  let r = await ai.callTool('project_memory', { action: 'add', text: 'Khách Hoa Sen ưu tiên hỗ trợ buổi sáng' }, { ctx: { projectId: 'p1' } });
  ok(!r.isError && proj.get('p1').memory[0].by === 'ai', 'AI ghi trí nhớ dự án qua lệnh');
  r = await ai.callTool('project_memory', { action: 'add', text: 'mật khẩu server là abc' }, { ctx: { projectId: 'p1' } });
  ok(r.isError && proj.get('p1').memory.length === 1, 'không ghi mật khẩu vào trí nhớ');
  saveBrowser([{ ...proj.get('p1'), instructions: 'Sửa hướng dẫn', memory: [] }]);
  ok(proj.get('p1').instructions === 'Sửa hướng dẫn' && proj.get('p1').memory.length === 1, 'trang Dự án lưu không xoá trí nhớ AI vừa ghi');
  await call('/api/proj/memory', { projectId: 'p1', action: 'auto', on: false });
  r = await ai.callTool('project_memory', { action: 'add', text: 'Điều mới' }, { ctx: { projectId: 'p1' } });
  ok(r.isError && /tắt tự ghi nhớ/.test(r.text), 'người dùng tắt tự ghi nhớ thì AI không ghi được');
  await call('/api/proj/memory', { projectId: 'p1', action: 'auto', on: true });
  r = await ai.callTool('project_files_search', { q: 'Singapore' }, { ctx: { projectId: 'p1' } });
  ok(/Hoa Sen/.test(r.text), 'lệnh tìm trong tệp dự án');
  r = await ai.callTool('project_file_read', { name: 'quy trinh' }, { ctx: { projectId: 'p1' } });
  ok(/B3 triển khai/.test(r.text), 'lệnh đọc tệp theo tên gần đúng');
  r = await ai.callTool('project_files_search', { q: 'x' }, { ctx: {} });
  ok(r.isError && /chưa thuộc dự án/.test(r.text), 'cuộc trò chuyện ngoài dự án: báo rõ');
  // artifacts
  r = await ai.callTool('artifact_create', { title: 'Trang giới thiệu', content: '<!doctype html><html><body><h1>Socin</h1></body></html>' }, { ctx: { projectId: 'p1', chatId: 'c1' } });
  const aid = r.artifact && r.artifact.id;
  ok(r.artifact && r.artifact.kind === 'html' && proj.get('p1').artifacts[0].id === aid, 'AI tạo artifact HTML trong dự án');
  r = await ai.callTool('artifact_update', { id: aid, old: '<h1>Socin</h1>', new: '<h1>Socin Studio</h1>', note: 'Đổi tiêu đề' }, { ctx: { projectId: 'p1' } });
  ok(r.artifact && r.artifact.version === 2, 'sửa artifact tạo phiên bản 2');
  const full = (await call(`/api/proj/artifact?project=p1&id=${aid}`)).artifact;
  ok(full.versions.length === 2 && full.versions[1].note === 'Đổi tiêu đề' && /Studio/.test(full.versions[1].content), 'lưu đủ lịch sử phiên bản');
  await call('/api/proj/artifact/restore', { projectId: 'p1', id: aid, version: 1 });
  ok(proj.readArt('p1', aid).versions.length === 3 && !/Studio/.test(proj.readArt('p1', aid).versions[2].content), 'khôi phục phiên bản cũ thành bản mới');
  r = await ai.callTool('artifact_create', { title: 'Ghi chú', content: 'abc' }, { ctx: { chatId: 'c9' } });
  ok(r.artifact && r.artifact.projectId === proj.NONE && proj.listArts('').some((a) => a.id === r.artifact.id), 'artifact trong cuộc trò chuyện ngoài dự án');
  let bad = false; try { proj.readArt('../x', 'y'); } catch { bad = true; } ok(bad, 'chặn mã dự án lạ (đường dẫn)');

  // nạp tài liệu kiểu Dify: Word/PowerPoint, trang web, cắt đoạn cha-con, tìm kiếm lai, trích nguồn
  const DX = require('./docextract.js');
  const zip = (files) => { const parts = [], cen = []; let off = 0; for (const [n, d] of Object.entries(files)) { const name = Buffer.from(n), data = Buffer.from(d); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); parts.push(h, name, data); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42); cen.push(c, name); off += 30 + name.length + data.length; } const cd = Buffer.concat(cen); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); return Buffer.concat([...parts, cd, e]); };
  const docx = zip({ 'word/document.xml': '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Hợp đồng VPS</w:t></w:r></w:p><w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>Gia hạn ngày 5 &amp; thanh toán trước</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Gói</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4GB</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>' });
  const dt = DX.officeText('hop-dong.docx', docx);
  ok(/^# Hợp đồng VPS/.test(dt) && /- Gia hạn ngày 5 & thanh toán/.test(dt) && /Gói \| 4GB/.test(dt), 'đọc Word .docx: tiêu đề, gạch đầu dòng, bảng');
  ok(/# Trang chiếu 1\nLịch triển khai/.test(DX.officeText('x.pptx', zip({ 'ppt/presentation.xml': '<p/>', 'ppt/slides/slide1.xml': '<a:p><a:t>Lịch triển khai</a:t></a:p>' }))), 'đọc PowerPoint .pptx theo trang chiếu');
  const ht = DX.htmlText('<html><head><title>Bảng giá</title><script>x()</script></head><body><nav>menu</nav><h2>Gói VPS</h2><ul><li>2GB</li><li>4GB</li></ul><footer>cuối</footer></body></html>');
  ok(ht.title === 'Bảng giá' && /## Gói VPS/.test(ht.text) && /- 4GB/.test(ht.text) && !/menu|cuối|x\(\)/.test(ht.text), 'trang web → chữ: bỏ menu/chân trang/script, giữ tiêu đề và danh sách');
  let blocked = ''; try { await DX.fetchPage('http://127.0.0.1:4777/api/apps'); } catch (e) { blocked = e.message; }
  ok(/nội bộ/.test(blocked) && DX.privateIp('192.168.1.5') && !DX.privateIp('8.8.8.8'), 'chặn nạp trang trong mạng nội bộ (SSRF)');
  const up = await call('/api/proj/file/upload', { projectId: 'p1', name: 'hop-dong.docx', b64: docx.toString('base64') });
  ok(up.ok && proj.get('p1').files.some((f) => f.name === 'hop-dong.md' && f.kind === 'docx'), 'tải Word lên thành tệp dự án');
  proj.addFile('p1', 'dieu-khoan.md', '[Trang 1]\n# Bảng giá\nGói 2GB 150k.\n\n[Trang 2]\n# Điều khoản\nKhách hàng renew trước ngày hết hạn được giảm 10%. Server đặt tại Singapore.', { kind: 'pdf' });
  const tree = P.chunkTree('Câu một. Câu hai dài hơn một chút. ' + 'Ba. '.repeat(200), 1200, 320);
  ok(tree.length >= 1 && tree[0].children.length >= 2 && tree[0].children.every((c) => c.length <= 520), 'cắt đoạn cha-con theo câu');
  const est = await proj.embedProject('p1');
  ok(!est.error && proj.ragStatus('p1').embedded === proj.ragStatus('p1').chunks && proj.ragStatus('p1').mode === 'lai', 'nhúng mọi đoạn bằng Ollama trên máy, chế độ tìm kiếm lai');
  const calls0 = embedCalls; await proj.embedProject('p1'); ok(embedCalls === calls0, 'không nhúng lại tệp không đổi');
  let hits = await proj.search('p1', 'customer renew discount Singapore', 3);
  ok(hits.length && hits[0].name === 'dieu-khoan.md' && hits[0].sem > 0.5 && /tr\.2/.test(hits[0].cite), 'tìm kiếm lai (ngữ nghĩa + từ khoá, câu tiếng Anh trúng đoạn tiếng Việt), trích nguồn tệp §đoạn tr.trang');
  await call('/api/proj/rag', { projectId: 'p1', semantic: 0 });
  hits = await proj.search('p1', 'customer renew discount Singapore', 3);
  ok(!hits.length || hits[0].sem === 0 || hits.every((h) => h.kw > 0), 'trọng số ngữ nghĩa 0 → chỉ từ khoá');
  await call('/api/proj/rag', { projectId: 'p1', semantic: 0.7 });
  const cx = await proj.contextFor('p1', 'khách renew được giảm bao nhiêu?', { budget: 'large' });
  ok(/\[dieu-khoan\.md §\d+ tr\.2\]/.test(cx.text) && /ghi nguồn/.test(cx.text), 'ngữ cảnh có đoạn kèm nhãn nguồn để model trích dẫn');
  const cxBig = await proj.contextFor('p1', 'khách renew được giảm bao nhiêu?', { budget: 'big' });
  const cxSmall = await proj.contextFor('p1', 'khách renew được giảm bao nhiêu?', { budget: 'small' });
  ok(cxBig.hits.length >= cxSmall.hits.length && cxSmall.hits.length <= 3, `máy lớn lấy nhiều đoạn RAG hơn (${cxBig.hits.length} so với ${cxSmall.hits.length})`);
  // nạp 3 tệp liên tiếp khi job nhúng đầu còn chạy: tệp sau không bị bỏ qua, chế độ vẫn là tìm kiếm lai
  {
    const p3 = proj.createProject({ name: 'Nạp nhiều tệp' }); embedDelay = 120;
    const waitIdle = async () => { for (let i = 0; i < 100; i++) { await new Promise((r) => setTimeout(r, 50)); const st = proj.ragStatus(p3.id); if (!(st.job && st.job.running)) return st; } return proj.ragStatus(p3.id); };
    proj.addFile(p3.id, 'a.md', '# Gia hạn\nKhách gia hạn VPS ngày 5 hằng tháng.');
    await new Promise((r) => setTimeout(r, 90)); // job đầu đang gọi Ollama
    proj.addFile(p3.id, 'b.md', '# Sao lưu\nServer sao lưu mỗi đêm ở Singapore.');
    proj.ragStatus(p3.id); // khung Dự án hỏi trạng thái giữa chừng (dựng chỉ mục mới khi chưa có vector)
    proj.addFile(p3.id, 'c.md', '# Triển khai\nTriển khai bản mới vào thứ Bảy.');
    proj.ragStatus(p3.id);
    await new Promise((r) => setTimeout(r, 100));
    const st = await waitIdle(); embedDelay = 0;
    ok(st.chunks >= 3 && st.embedded === st.chunks && st.mode === 'lai', `nạp 3 tệp liên tiếp: nhúng đủ ${st.embedded}/${st.chunks} đoạn, chế độ ${st.mode}`);
  }
  ai.localBudget = () => 'big';
  const viaHttp = await call('/api/proj/context?project=p1&budget=local&q=' + encodeURIComponent('gia hạn'));
  ok(viaHttp && typeof viaHttp.text === 'string' && viaHttp.text.length > 0 && viaHttp.hits.length >= cxSmall.hits.length, 'budget=local: máy chủ tự chọn theo ngữ cảnh model trên máy');
  r = await ai.callTool('project_files_search', { q: 'gia hạn hợp đồng' }, { ctx: { projectId: 'p1' } });
  ok(/\[hop-dong\.md §1\]/.test(r.text), 'lệnh tìm trả nguồn trích dẫn');

  // agent trong chat: tạo bằng lời, gọi, quyền không vượt chat
  r = await ai.callTool('create_agent', { name: 'Trực VPS', icon: '🛡', role: 'Theo dõi VPS khách', tools: ['hub_status', 'vps_servers', 'khong_co_lenh'], mode: 'full' }, { mode: 'edit', ctx: { projectId: 'p1' } });
  ok(!r.isError && r.meta.agent.name === 'Trực VPS', 'trợ lý tạo agent ngay trong chat');
  const agList = JSON.parse((await ai.callTool('list_agents', {})).text);
  const made = agList.find((g) => g.name === 'Trực VPS');
  ok(made && made.mode === 'read' && made.tools.join() === 'hub_status,vps_servers', 'agent tạo từ chat: bỏ lệnh không có, quyền không vượt quyền chat');
  ok((await ai.callTool('create_agent', { name: 'trực vps', role: 'x' }, { mode: 'edit' })).isError, 'không tạo trùng tên agent');
  r = await ai.callTool('ask_agent', { agent: 'Trực VPS', task: 'tóm tắt tình hình' }, { mode: 'edit' });
  ok(!r.isError && /Trả lời|xong/i.test(r.text), 'gọi agent vừa tạo bằng ask_agent');

  // luồng
  const tools = (await ai.allTools(true)).map((t) => t.name);
  ok(['thread_start', 'thread_message', 'schedule_create', 'project_memory', 'artifact_create'].every((n) => tools.includes(n)), 'sổ lệnh có lệnh luồng, định kỳ, trí nhớ, artifact');
  r = await ai.callTool('thread_start', { title: 'Viết kế hoạch tuần', task: 'viết kế hoạch triển khai tuần này' }, { ctx: { projectId: 'p1', chatId: 'main1' } });
  ok(!r.isError && r.thread && r.thread.status === 'working', 'trợ lý mở luồng mới, trả về ngay');
  const t1 = await until(() => { const t = threads.threads.get(r.thread.id); return t.status === 'done' && t; });
  ok(t1 && t1.messages.some((m) => m.content.some((b) => b.type === 'tool_use' && b.name === 'artifact_create')) && proj.get('p1').artifacts.some((a) => a.title === 'Kế hoạch tuần'), 'luồng chạy ở server, tạo artifact trong dự án');
  ok(seenCtx.some((c) => /LUỒNG riêng/.test(c) && /Sửa hướng dẫn/.test(c)), 'luồng nhận ngữ cảnh dự án');
  const rep = threads.reports().find((x) => x.threadId === t1.id);
  ok(rep && rep.parentId === 'main1' && /✅/.test(rep.text), 'kết quả luồng báo về khung chính');
  // chờ duyệt
  const t2 = threads.start({ title: 'Đề xuất tri thức', task: 'việc cần duyệt', projectId: 'p1', mode: 'full' });
  await until(() => t2.status === 'waiting');
  ok(t2.status === 'waiting' && t2.pending && /vps_backup|Sao lưu/.test(t2.pending.title + t2.pending.name), 'lệnh lớn trong luồng: trạng thái chờ bạn');
  threads.decide(t2.id, 'no');
  await until(() => t2.status === 'done');
  ok(t2.status === 'done' && t2.messages.some((m) => m.content.some((b) => b.type === 'tool_result' && /từ chối/.test(JSON.stringify(b)))), 'từ chối lệnh lớn, luồng chạy tiếp và xong');
  ok(proj.get('p1').memory.some((m) => /17h/.test(m.text)), 'luồng ghi trí nhớ dự án');
  // song song + hàng chờ
  const many = [1, 2, 3].map((i) => threads.start({ title: 'Việc lâu ' + i, task: 'việc lâu ' + i }));
  await sleep(80);
  ok(many.filter((t) => t.queued).length === 1, 'chạy song song tối đa 2 luồng, luồng thứ 3 xếp hàng');
  await until(() => many.every((t) => t.status === 'done'));
  ok(many.every((t) => t.status === 'done'), 'ba luồng đều xong');
  threads.message(t1.id, 'thêm phần ngân sách');
  await until(() => t1.status === 'done' && t1.messages.length > 4);
  ok(t1.messages.some((m) => m.role === 'user' && /ngân sách/.test(JSON.stringify(m))), 'nhắn tiếp vào luồng đã xong');
  // hộp thư: nhắn vào luồng đang chạy, AI đọc ở bước kế tiếp (không phải dừng luồng)
  const tb = threads.start({ title: 'Việc lâu có nhắn thêm', task: 'việc lâu cần sửa hướng' });
  await sleep(50);
  ok(tb.status === 'working' && threads.message(tb.id, 'đổi sang báo cáo ngắn') && threads.brief(tb).inbox === 1, 'nhắn vào luồng đang chạy: tin vào hộp thư, không báo lỗi');
  await until(() => tb.status === 'done' && !(tb.inbox || []).length);
  const ib = tb.messages.findIndex((m) => m.role === 'user' && /nhắn thêm trong lúc bạn đang làm/.test(JSON.stringify(m)) && /báo cáo ngắn/.test(JSON.stringify(m)));
  ok(tb.status === 'done' && ib > 0 && tb.messages.slice(ib + 1).some((m) => m.role === 'assistant'), 'luồng đọc tin nhắn thêm rồi trả lời tiếp trong cùng lượt');
  const tc = threads.start({ title: 'Việc lâu bị dừng', task: 'việc lâu rồi dừng' }); await sleep(30);
  threads.message(tc.id, 'tin sẽ bị bỏ'); threads.stop(tc.id);
  await until(() => tc.status === 'stopped');
  ok(tc.status === 'stopped' && !(tc.inbox || []).length && !JSON.stringify(tc.messages).includes('tin sẽ bị bỏ'), 'bấm Dừng thì bỏ hộp thư, không chạy tiếp');
  r = await ai.callTool('thread_message', { thread: 'kế hoạch tuần', text: 'đổi thứ 2 thành thứ 3' }, {});
  ok(!r.isError && /Đã chuyển/.test(r.text), 'trợ lý chuyển tin vào luồng theo tên');
  await until(() => t1.status === 'done');
  const st = await call('/api/threads/state');
  ok(st.threads.length >= 5 && st.reports.length >= 5 && !('messages' in st.threads[0] && Array.isArray(st.threads[0].messages)), 'trạng thái luồng gọn (không kèm tin nhắn)');
  await call('/api/threads/ack', { ids: st.reports.map((x) => x.id) });
  ok((await call('/api/threads/state')).reports.length === 0, 'đánh dấu đã nhận báo cáo');

  // định kỳ
  r = await ai.callTool('schedule_create', { name: 'Báo cáo sáng', when: '8h sáng hằng ngày', prompt: 'Tổng hợp tình hình máy' }, { confirmed: true, mode: 'full', ctx: { projectId: 'p1', chatId: 'main1' } });
  ok(!r.isError && /Hằng ngày lúc 08:00/.test(r.text), 'trợ lý đặt việc định kỳ bằng câu tiếng Việt');
  r = await ai.callTool('schedule_create', { name: 'x', when: '8h' }, { mode: 'edit' });
  ok(r.isError, 'đặt định kỳ là lệnh lớn: cần người dùng đồng ý');
  const s = threads.schedules()[0];
  // giả lập: lần chạy gần nhất cách đây 25 giờ → tới hạn
  const list = threads.schedules(); list[0].lastRun = Date.now() - 25 * 3600 * 1000; fs.writeFileSync(path.join(WS, 'socin-studio', 'schedules.json'), JSON.stringify(list));
  const before = threads.threads.size;
  const nextBefore = P.nextRun(s.when, Date.now() - 25 * 3600 * 1000);
  threads.tick();
  const ran = Date.now() - nextBefore <= 6 * 3600 * 1000;
  ok(ran ? threads.threads.size === before + 1 : threads.schedules()[0].lastRun > Date.now() - 5000, ran ? 'tới giờ: mở luồng mới cho việc định kỳ' : 'lỡ quá 6 giờ: bỏ lần lỡ, chờ lần sau');
  const th = await call('/api/threads/schedules/run', { id: s.id });
  const t3 = await until(() => { const t = threads.threads.get(th.thread.id); return t.status === 'done' && t; });
  ok(t3 && t3.via === 'chạy thử' && t3.scheduleId === s.id && t3.projectId === 'p1', 'chạy thử việc định kỳ: luồng trong dự án');
  ok(threads.schedules()[0].runs >= 1 && threads.schedules()[0].lastThreadId, 'ghi lần chạy của lịch');
  // định kỳ chạy flow
  const fl = (await (async () => { const res = {}; const s2 = JSON.stringify({ flow: { name: 'Chào', nodes: [{ id: 'a', type: 'trigger', name: 'Bắt đầu', cfg: { schedule: '07:00' } }, { id: 'b', type: 'output', name: 'Kết quả', cfg: { template: 'Chào {{input}}' } }], edges: [{ from: 'a', to: 'b' }] } }); await flow({ method: 'POST', on: (e, fn) => { if (e === 'data') fn(Buffer.from(s2)); if (e === 'end') fn(); } }, res, new URL('http://x/api/flow/flow/save')); return res.body; })());
  ok(fl && fl.flow, 'tạo flow mẫu');
  const sf = threads.saveSchedule({ name: 'Chạy flow chào', when: { kind: 'weekly', days: [1], time: '09:00' }, target: { kind: 'flow', flowId: fl.flow.id, prompt: 'Lucid' } });
  ok(/T2 lúc 09:00/.test(sf.desc) && sf.next > Date.now(), 'lịch hằng tuần cho flow');
  const tf = threads.runSchedule(threads.schedules().find((x) => x.id === sf.id), 'chạy thử');
  await until(() => tf.status === 'done');
  ok(tf.status === 'done' && /Chào Lucid/.test(tf.result), 'định kỳ chạy flow trong luồng, lấy kết quả flow');
  ok((await call('/api/threads/schedules')).flows.some((x) => x.time === '07:00'), 'trang Định kỳ thấy lịch "Bắt đầu hằng ngày" của Flow');

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
