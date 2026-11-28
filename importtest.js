// Test nhập dự án từ AI khác (Claude, ChatGPT, Gemini, dán tay) vào Socin Studio. Không cần mạng.
const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
const IC = require('./importcore.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubimp-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

/** ZIP nhỏ (deflate) cho test. */
function zip(files) {
  const locals = []; const central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw); const nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, data); central.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---- dữ liệu mẫu theo đúng cấu trúc file xuất ----
const claudeZip = zip({
  'conversations.json': JSON.stringify([
    { uuid: 'c1', name: 'Kế hoạch ra mắt', created_at: '2026-10-01T08:00:00Z', chat_messages: [
      { sender: 'human', text: 'Lên kế hoạch ra mắt app', content: [{ type: 'text', text: 'Lên kế hoạch ra mắt app. Khoá của mình: sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456' }], attachments: [{ file_name: 'brief.txt', extracted_content: 'Ra mắt ngày 15/12' }] },
      { sender: 'assistant', text: '', content: [{ type: 'text', text: 'Kế hoạch 3 bước: teaser, beta, ra mắt.' }, { type: 'tool_use', name: 'x' }] }] },
    { uuid: 'c2', name: 'Hỏi nhanh', created_at: '2026-09-01T08:00:00Z', chat_messages: [{ sender: 'human', text: 'mật khẩu: hunter2pass có an toàn không?' }, { sender: 'assistant', text: 'Không, hãy đổi.' }] },
    { uuid: 'c3', name: 'Rỗng', chat_messages: [] },
  ]),
  'projects.json': JSON.stringify([
    { uuid: 'p1', name: 'Ra mắt Socin', description: 'Dự án marketing', prompt_template: 'Luôn trả lời tiếng Việt, giọng thân thiện.', docs: [{ filename: 'thuong-hieu.md', content: '# Thương hiệu\nMàu chính xanh lá.' }, { filename: 'trong.md', content: '  ' }] },
    { uuid: 'p0', name: 'How to use Claude', is_starter_project: true, prompt_template: '', docs: [] },
  ]),
  'memories.json': JSON.stringify([{ conversations_memory: '- Người dùng là chủ doanh nghiệp nhỏ\n- Thích câu trả lời ngắn', project_memories: { p1: '**Bối cảnh**\n- Ra mắt vào tháng 12\n- Ngân sách 50 triệu' } }]),
  'users.json': '[]',
});
const gptConvs = [
  { title: 'Viết email chào hàng', create_time: 1727769600.5, conversation_id: 'g1', gizmo_id: 'g-p-abc', gizmo_type: 'snorlax', current_node: 'n4', mapping: {
    n0: { id: 'n0', message: null, parent: null, children: ['n1'] },
    n1: { id: 'n1', parent: 'n0', children: ['n2'], message: { author: { role: 'user' }, content: { content_type: 'user_editable_context', user_profile: 'Tôi bán cà phê', user_instructions: 'Trả lời ngắn' }, metadata: { is_visually_hidden_from_conversation: true } } },
    n2: { id: 'n2', parent: 'n1', children: ['n3', 'nx'], message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Viết email chào hàng cà phê'] } } },
    nx: { id: 'nx', parent: 'n2', children: [], message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['Bản nháp bị bỏ'] } } },
    n3: { id: 'n3', parent: 'n2', children: ['n4'], message: { author: { role: 'tool' }, content: { content_type: 'text', parts: ['tool output'] } } },
    n4: { id: 'n4', parent: 'n3', children: [], message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['Kính gửi anh chị, cà phê Đà Lạt…'] } } } } },
  { title: 'Câu hỏi lẻ', create_time: 1727000000, conversation_id: 'g2', current_node: 'm2', mapping: {
    m1: { id: 'm1', parent: null, children: ['m2'], message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['2+2?'] } } },
    m2: { id: 'm2', parent: 'm1', children: [], message: { author: { role: 'assistant' }, content: { content_type: 'code', text: 'print(4)' } } } } },
];
const gemini = [
  { header: 'Gemini Apps', title: 'Prompted Gợi ý tên quán cà phê', time: '2026-11-01T10:00:00Z', products: ['Gemini Apps'], safeHtmlItem: [{ html: '<p>Một vài gợi ý:</p><ul><li>Mây</li><li>Gió</li></ul>' }] },
  { header: 'Gemini Apps', title: 'Prompted Thêm tên tiếng Anh', time: '2026-11-01T10:10:00Z', products: ['Gemini Apps'], safeHtmlItem: [{ html: '<p>Cloud &amp; Wind</p>' }] },
  { header: 'Gemini Apps', title: 'Prompted Thời tiết mai', time: '2026-11-03T09:00:00Z', products: ['Gemini Apps'], safeHtmlItem: [{ html: '<p>Nắng</p>' }] },
  { header: 'Search', title: 'Searched for x', time: '2026-11-03T09:00:00Z', products: ['Search'] },
];

// ---- lõi ----
{
  const s = IC.scrub('key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX12 và AKIAABCDEFGHIJKLMNOP, password=SuperSecret9, ghp_' + 'a'.repeat(36) + '\n-----BEGIN RSA PRIVATE KEY-----\nMIIx\n-----END RSA PRIVATE KEY-----');
  ok(s.hidden === 5 && !/sk-proj|AKIA|SuperSecret|ghp_|MIIx/.test(s.text) && /password=\[đã ẩn\]/.test(s.text), 'ẩn khoá API, khoá AWS, GitHub, mật khẩu, private key');
  ok(IC.scrub('Mật khẩu: abc12345 nhé').text === 'Mật khẩu: [đã ẩn] nhé' && IC.scrub('mật khẩu ngắn').hidden === 0, 'ẩn mật khẩu tiếng Việt, không ẩn nhầm câu thường');

  const c = IC.parseExport('data-2026.zip', claudeZip);
  ok(c.source === 'claude' && c.projects.length === 1 && c.projects[0].name === 'Ra mắt Socin', 'Claude: đọc dự án từ projects.json, bỏ dự án mẫu');
  ok(c.projects[0].instructions.includes('tiếng Việt') && c.projects[0].docs.length === 1 && c.projects[0].docs[0].name === 'thuong-hieu.md', 'Claude: hướng dẫn (prompt_template) và tài liệu, bỏ tài liệu trống');
  ok(c.projects[0].memory.join('|') === 'Ra mắt vào tháng 12|Ngân sách 50 triệu' && c.generalMemory.length === 2, 'Claude: trí nhớ dự án và trí nhớ chung từ memories.json');
  ok(c.conversations.length === 2 && c.conversations[0].messages[0].text.includes('Ra mắt ngày 15/12') && c.conversations[0].messages[1].text === 'Kế hoạch 3 bước: teaser, beta, ra mắt.', 'Claude: cuộc trò chuyện gồm nội dung tệp đính kèm, bỏ khối lệnh, bỏ cuộc rỗng');

  const g = IC.parseExport('conversations.json', Buffer.from(JSON.stringify(gptConvs)));
  ok(g.source === 'chatgpt' && g.conversations.length === 2, 'ChatGPT: đọc conversations.json');
  const g1 = g.conversations.find((x) => x.id === 'chatgpt:g1');
  ok(g1.messages.map((m) => m.role + ':' + m.text).join('|') === 'user:Viết email chào hàng cà phê|assistant:Kính gửi anh chị, cà phê Đà Lạt…', 'ChatGPT: đi đúng nhánh đang hiện, bỏ tin ẩn, lệnh, bản nháp bị bỏ');
  ok(g.projects.length === 1 && g1.projectKey === g.projects[0].key && g.projects[0].instructions === 'Tôi bán cà phê\n\nTrả lời ngắn', 'ChatGPT: gom cuộc trong Project thành dự án, lấy hướng dẫn tuỳ chỉnh');
  ok(g.conversations.find((x) => x.id === 'chatgpt:g2').messages[1].text.includes('```'), 'ChatGPT: khối mã giữ định dạng');
  const gz = IC.parseExport('chatgpt.zip', zip({ 'conversations.json': JSON.stringify(gptConvs), 'chat.html': '<html></html>' }));
  ok(gz.source === 'chatgpt' && gz.conversations.length === 2, 'ChatGPT: đọc thẳng file ZIP xuất dữ liệu');

  const m = IC.parseExport('takeout.zip', zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.json': JSON.stringify(gemini) }));
  ok(m.source === 'gemini' && m.conversations.length === 2, 'Gemini: gom các lượt gần nhau thành cuộc trò chuyện, bỏ hoạt động không phải Gemini');
  ok(m.conversations[0].messages.length === 4 && m.conversations[0].messages[0].text === 'Gợi ý tên quán cà phê' && /- Mây/.test(m.conversations[0].messages[1].text) && m.conversations[0].messages[3].text === 'Cloud & Wind', 'Gemini: lời hỏi bỏ chữ "Prompted", câu trả lời HTML thành chữ');

  let err = ''; try { IC.parseExport('x.zip', zip({ 'a.txt': 'hi' })); } catch (e) { err = e.message; }
  ok(/Không nhận ra/.test(err), 'ZIP lạ: báo rõ định dạng hỗ trợ');
  const p = IC.fromPaste({ name: 'Gem bán hàng', instructions: 'Bạn là trợ lý bán hàng', memory: '- thích emoji\n- ở Hà Nội', docs: [{ name: 'gia.md', text: 'Giá 30k' }, { text: ' ' }] });
  ok(p.projects[0].docs.length === 1 && p.projects[0].memory.length === 2, 'Dán tay: một dự án với hướng dẫn, trí nhớ, tài liệu');
  const tm = IC.toThreadMessages([{ role: 'assistant', text: 'Chào' }, { role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'assistant', text: 'c' }]);
  ok(tm.length === 4 && tm[0].role === 'user' && tm[2].content[0].text === 'a\n\nb', 'tin nhắn luồng: bắt đầu bằng người dùng, gộp tin liền vai');
  const files = IC.transcriptFiles(Array.from({ length: 30 }, (_, i) => ({ title: 'Cuộc ' + i, createdAt: 0, messages: [{ role: 'user', text: 'x'.repeat(20000) }] })), 'claude', 250000);
  ok(files.length === 3 && files.every((f) => Buffer.byteLength(f.text) <= 250000) && files[0].name === 'Trò chuyện Claude 1.md', 'bản ghi trò chuyện chia thành nhiều tệp vừa giới hạn');
}

// ---- module thật: xem trước → nhập ----
(async () => {
  let asked = null;
  const json = (res, code, obj) => { res.code = code; res.body = obj; };
  const ai = { ask: async ({ messages }) => { asked = messages[0].content[0].text; return { ok: true, content: [{ type: 'text', text: 'Tóm tắt:\n- Ra mắt app ngày 15/12\n- Khoá sk-ant-api03-zzzzzzzzzzzzzzzzzzzzzzzzzz\nkhông phải gạch đầu dòng' }] }; }, register() {}, allTools: async () => [] };
  const proj = require('./socinproject.js')({ WS, json, ai, fetchImpl: async () => { throw new Error('offline'); }, ollamaUrl: 'http://127.0.0.1:9' });
  const threads = require('./socinthreads.js')({ WS, json, body: async () => ({}), ai, proj, flow: {}, tickMs: 1e9 });
  const imp = require('./socinimport.js')({ json, ai, proj, threads });
  const call = async (r, b) => { const req = new (require('stream').Readable)({ read() {} }); req.method = 'POST'; req.push(JSON.stringify(b)); req.push(null); const res = {}; await imp(req, res, new URL('http://x/api/import/' + r)); return res; };

  let r = await call('preview', { name: 'claude.zip', b64: claudeZip.toString('base64') });
  ok(r.code === 200 && r.body.importId && r.body.sourceName === 'Claude' && r.body.projects.length === 1 && r.body.conversations.length === 2, 'xem trước: dự án và cuộc trò chuyện');
  ok(r.body.hidden === 2 && !JSON.stringify(r.body).includes('hunter2pass'), 'xem trước: đã ẩn khoá và mật khẩu, báo số mục ẩn');
  ok(r.body.conversations[0].title === 'Kế hoạch ra mắt' && !('messages' in r.body.conversations[0] && Array.isArray(r.body.conversations[0].messages)), 'xem trước gọn: không gửi toàn bộ tin nhắn về trình duyệt');
  const id = r.body.importId;
  r = await call('commit', { importId: id, projects: ['claude:p1'], names: { 'claude:p1': 'Ra mắt Socin 2026' }, conversations: ['claude:c1', 'claude:c2'], looseTarget: 'proj:claude:p1', threads: true, summarize: true });
  ok(r.code === 200 && r.body.results.length === 2 && r.body.results[1].projectId === r.body.results[0].projectId, 'nhập: dự án gốc và trò chuyện lẻ vào cùng dự án đã chọn');
  const made = proj.all().find((x) => x.name === 'Ra mắt Socin 2026');
  ok(made && made.instructions.includes('tiếng Việt') && made.files.some((f) => f.name === 'thuong-hieu.md'), 'nhập: dự án mới có hướng dẫn và tài liệu thành Tệp');
  ok(made.files.some((f) => /^Trò chuyện Claude/.test(f.name)), 'nhập: bản ghi trò chuyện thành Tệp tra cứu được');
  ok(made.memory.some((x) => x.text === 'Ngân sách 50 triệu') && made.memory.some((x) => x.text === 'Ra mắt app ngày 15/12') && made.memory.some((x) => x.text === 'Thích câu trả lời ngắn'), 'nhập: trí nhớ từ file xuất, trí nhớ chung và AI tóm tắt');
  ok(!made.memory.some((x) => /sk-ant/.test(x.text)) && !/hunter2pass|sk-ant-api03-abc/.test(asked), 'không gửi khoá cho model tóm tắt, không lưu khoá vào trí nhớ');
  const hits = await proj.search(made.id, 'teaser beta ra mắt', 3);
  ok(hits.length && /teaser/.test(hits[0].text), 'trợ lý tìm được nội dung trò chuyện cũ trong Tệp');
  const ths = [...threads.threads.values()].filter((t) => t.projectId === made.id);
  ok(ths.length === 2 && ths.every((t) => t.status === 'done' && t.via === 'import') && ths.some((t) => t.messages.length === 2 && /teaser/.test(t.result)), 'nhập: cuộc trò chuyện thành luồng đã xong, nhắn tiếp được');
  const fileText = fs.readFileSync(path.join(WS, 'socin-studio', 'project-data', made.id, 'files', made.files.find((f) => /^Trò chuyện/.test(f.name)).id + '.txt'), 'utf8');
  ok(!/sk-ant-api03-abc|hunter2pass/.test(fileText) && /\[đã ẩn\]/.test(fileText), 'tệp lưu trên máy không chứa khoá, mật khẩu');

  r = await call('preview', { name: 'conversations.json', b64: Buffer.from(JSON.stringify(gptConvs)).toString('base64') });
  r = await call('commit', { importId: r.body.importId, projects: [], conversations: ['chatgpt:g2'], looseTarget: 'new', looseName: 'Hỏi lẻ ChatGPT', threads: false });
  const lone = proj.all().find((x) => x.name === 'Hỏi lẻ ChatGPT');
  ok(lone && lone.files.length === 1 && !lone.instructions, 'nhập trò chuyện lẻ vào dự án mới, không mở luồng khi tắt');
  ok((await call('commit', { importId: 'impx', conversations: [] })).code === 410, 'bản đọc hết hạn: báo chọn lại file');
  ok((await call('preview', { name: 'a.bin', b64: Buffer.from('xx').toString('base64') })).code === 400, 'file không đọc được: báo lỗi rõ');
  r = await call('preview', { paste: { name: 'Gem bán hàng', instructions: 'Bạn là trợ lý bán hàng', docs: [{ name: 'gia.md', text: 'Giá cà phê sữa 30k' }] } });
  r = await call('commit', { importId: r.body.importId, projects: ['paste:1'] });
  ok(proj.all().some((x) => x.name === 'Gem bán hàng' && x.files.length === 1 && x.instructions === 'Bạn là trợ lý bán hàng'), 'dán tay: tạo dự án');

  console.log(`\n${pass} đạt, ${fail} lỗi`); fs.rmSync(T, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
