// Test lõi hội thoại Socin Studio (public/convcore.js): phiên bản câu hỏi (sửa / hỏi lại), chuyển phiên bản, nhánh lồng nhau,
// rẽ nhánh sang cuộc trò chuyện mới, nén hội thoại (bản gửi model), lưu trữ qua AICore.cleanChats, ngưỡng nén của thư ký.
const CC = require('./public/convcore.js');
const A = require('./public/aicore.js');
const R = require('./public/rolecore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

const U = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const AI = (t) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });
const texts = (c) => c.messages.map((m) => A.textOf(m) || '·').join('|');

// hội thoại: q1 a1 q2 a2 (có một lượt lệnh ở giữa)
const tr = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }] }] };
const chat0 = { id: 'c1', title: 'Thử', messages: [U('q1'), { role: 'assistant', content: [{ type: 'text', text: 'xem' }, { type: 'tool_use', id: 't1', name: 'hub_status', input: {} }] }, tr, AI('a1'), U('q2'), AI('a2')] };

ok(CC.isAsk(chat0.messages[0]) && !CC.isAsk(tr) && !CC.isAsk(chat0.messages[1]), 'isAsk: câu hỏi có chữ, không tính lượt kết quả lệnh');
ok(CC.fork(chat0, 2, []) === chat0, 'không tách phiên bản ở lượt kết quả lệnh');

// sửa q2 → phiên bản 2
let c = CC.fork(chat0, 4, [U('q2 sửa'), AI('b2')]);
ok(texts(c) === 'q1|xem|·|a1|q2 sửa|b2', 'sửa câu: phần sau thay bằng câu mới');
ok(JSON.stringify(CC.versionInfo(c, 4)) === '{"cur":1,"total":2}', 'phiên bản: 2/2');
c = CC.switchVersion(c, 4, 0);
ok(texts(c) === 'q1|xem|·|a1|q2|a2' && CC.versionInfo(c, 4).cur === 0, 'chuyển về phiên bản 1: câu và trả lời cũ');
c = CC.switchVersion(c, 4, 1);
ok(texts(c) === 'q1|xem|·|a1|q2 sửa|b2', 'chuyển lại phiên bản 2');
ok(CC.switchVersion(c, 4, 5) === c && CC.switchVersion(c, 4, 1) === c, 'phiên bản không có / đang chọn: giữ nguyên');

// hỏi lại (fork rồi tự gửi) ở câu đầu → nhánh lồng: phiên bản cũ của q1 mang theo nhánh ở q2
c = CC.fork(c, 0, [U('q1'), AI('a1 mới')]);
ok(texts(c) === 'q1|a1 mới' && CC.versionInfo(c, 0).total === 2 && !CC.versionInfo(c, 4), 'hỏi lại câu đầu: nhánh sâu hơn đi theo phiên bản cũ');
c = CC.switchVersion(c, 0, 0);
ok(texts(c) === 'q1|xem|·|a1|q2 sửa|b2' && CC.versionInfo(c, 4).total === 2, 'quay lại phiên bản cũ của câu đầu: nhánh ở q2 còn nguyên');
ok(texts(CC.switchVersion(c, 4, 0)) === 'q1|xem|·|a1|q2|a2', 'nhánh lồng vẫn chuyển được');

// giới hạn số phiên bản
let many = chat0; for (let i = 0; i < 12; i++) many = CC.fork(many, 4, [U('q2 #' + i), AI('x')]);
const vi = CC.versionInfo(many, 4);
ok(vi.total === CC.LIMITS.versions && vi.cur === vi.total - 1 && A.textOf(many.messages[4]) === 'q2 #11', `tối đa ${CC.LIMITS.versions} phiên bản, bỏ bản cũ nhất`);

// rẽ nhánh
const b = CC.branchOut({ ...chat0, compact: { cut: 4, summary: 's' } }, 3, 'c2');
ok(b.id === 'c2' && b.title === '↳ Thử' && texts(b) === 'q1|xem|·|a1' && b.branchOf.id === 'c1' && b.branchOf.at === 3 && b.compact.cut === 4, 'rẽ nhánh: cuộc trò chuyện mới tới tin đã chọn');
ok(CC.branchOut(b, 0, 'c3').title === '↳ Thử', 'rẽ nhánh từ nhánh: không lặp ↳');

// nén
const k = { cut: 4, summary: '- người dùng hỏi q1, đã xem trạng thái' };
const fm = CC.forModel(chat0.messages, k);
ok(fm.length === 4 && /Tóm tắt phần trước/.test(A.textOf(fm[0])) && fm[1].role === 'assistant' && A.textOf(fm[2]) === 'q2', 'gửi model: phần trước cut thay bằng tóm tắt');
ok(CC.forModel(chat0.messages, { cut: 2, summary: 'x' }) === chat0.messages && CC.forModel(chat0.messages, null) === chat0.messages, 'cut không phải câu hỏi / chưa nén: gửi nguyên');
const cf = CC.fork({ ...chat0, compact: k }, 4, []); const cf2 = CC.fork({ ...chat0, compact: k }, 0, []);
ok(cf.compact === k && cf2.compact === null, 'sửa câu sau phần đã nén giữ tóm tắt; sửa câu trong phần đã nén thì bỏ tóm tắt');

// lưu trữ
const saved = A.cleanChats([{ ...many, compact: k, branchOf: { id: 'c0', at: 1 } }])[0];
ok(saved.forks.length === 1 && saved.forks[0].versions.length === CC.LIMITS.versions && saved.compact.cut === 4 && saved.branchOf.id === 'c0', 'cleanChats giữ phiên bản, tóm tắt, nguồn rẽ nhánh');
const withImg = CC.fork({ id: 'i', title: 't', messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'ảnh' }] }, AI('a')] }, 0, [U('ảnh 2')]);
const si = A.cleanChats([withImg])[0];
ok(si.forks[0].versions[0].m[0].content[0].text === '[ảnh]', 'ảnh trong phiên bản cũ lưu thành chữ cho nhẹ');
ok(!A.cleanChats([{ ...chat0, forks: [{ at: 99, cur: 1, versions: [{ m: [] }, null] }, { at: 4, cur: 0, versions: [{ m: [] }] }] }])[0].forks, 'phiên bản hỏng / vượt độ dài bị bỏ');
const long = { id: 'l', title: 'dài', messages: Array.from({ length: 420 }, (_, i) => (i % 2 ? AI('a' + i) : U('q' + i))), forks: [{ at: 0, cur: 1, versions: [{ m: [], f: [] }, null] }], compact: { cut: 10, summary: 's' } };
const sl = A.cleanChats([long])[0];
ok(sl.messages.length === 400 && !sl.forks && !sl.compact, 'cắt bớt tin cũ quá 400: bỏ phiên bản và tóm tắt (vị trí không còn đúng)');

// thư ký nén: ngưỡng và lời nhờ
const big = Array.from({ length: 30 }, (_, i) => (i % 2 ? AI('trả lời '.repeat(80)) : U('hỏi ' + i)));
ok(!R.compressPlan(big.slice(0, 8), {}).need && R.compressPlan(big.slice(0, 8), {}, true).need, 'Nén ngay (force): bỏ qua ngưỡng token');
ok(!R.compressPlan(big.slice(0, 5), {}, true).need, 'Nén ngay: hội thoại quá ngắn thì không nén');
ok(/trò chuyện/.test(R.compressPrompt([U('a')], 'chat')) && /lập trình/.test(R.compressPrompt([U('a')])), 'lời nhờ tóm tắt: riêng cho Trò chuyện và Socin Code');

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
