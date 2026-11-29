// Nhóm agent của Socin Studio (hàm thuần, dùng chung trình duyệt và Node để test): nhiều agent cùng làm một việc theo 4 chế độ.
// - Lần lượt: agent sau nhận kết quả của agent trước (soạn → biên tập → kiểm tra).
// - Song song: mọi agent làm cùng lúc, người tổng hợp gộp lại (nhiều góc nhìn, nhanh).
// - Làm – duyệt (vòng lặp): agent đầu làm, người duyệt chấm; chưa đạt thì làm lại theo góp ý, tối đa N vòng.
// - Tranh luận: các agent trả lời, đọc ý của nhau rồi phản biện / sửa qua N vòng; người tổng hợp chốt kết luận.
// Học ý tưởng từ LibreChat (chuỗi agent) và LobeChat (nhóm agent, người điều phối); mã tự viết.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.GroupCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const MODES = {
    sequential: { label: 'Lần lượt', icon: '➡️', desc: 'Agent sau nhận kết quả của agent trước, như dây chuyền: soạn → biên tập → kiểm tra.' },
    parallel: { label: 'Song song', icon: '🔀', desc: 'Mọi agent làm cùng lúc theo vai của mình, người tổng hợp gộp thành một câu trả lời.' },
    loop: { label: 'Làm – duyệt', icon: '🔁', desc: 'Agent đầu làm, người duyệt chấm; chưa đạt thì làm lại theo góp ý (tối đa số vòng đặt ra).' },
    debate: { label: 'Tranh luận', icon: '⚖️', desc: 'Các agent nêu ý, đọc ý của nhau rồi phản biện qua vài vòng; người tổng hợp chốt kết luận.' },
  };
  const LIMITS = { groups: 30, members: 6, rounds: 5, outChars: 6000, taskChars: 20000 };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const ID = /^[\w-]{1,40}$/;

  function cleanGroup(raw) {
    if (!isObj(raw)) throw new Error('Nhóm không hợp lệ');
    const name = str(raw.name, 60); if (!name) throw new Error('Nhóm cần có tên');
    const mode = MODES[raw.mode] ? raw.mode : 'sequential';
    const members = [...new Set((Array.isArray(raw.members) ? raw.members : []).map((x) => String(x)).filter((x) => ID.test(x)))].slice(0, LIMITS.members);
    const min = mode === 'loop' ? 1 : 2;
    if (members.length < min) throw new Error(mode === 'loop' ? 'Chế độ Làm – duyệt cần ít nhất 1 agent làm' : `Chế độ ${MODES[mode].label} cần ít nhất 2 agent`);
    const judge = ID.test(String(raw.judge || '')) ? String(raw.judge) : '';
    if (mode === 'loop' && members.length < 2 && !judge) throw new Error('Chế độ Làm – duyệt cần người duyệt: chọn agent duyệt hoặc thêm agent thứ hai');
    const rounds = Math.max(1, Math.min(LIMITS.rounds, Math.round(Number(raw.rounds) || (mode === 'debate' ? 2 : 3))));
    return { id: ID.test(String(raw.id || '')) ? String(raw.id) : 'grp' + Date.now().toString(36), name, icon: str(raw.icon, 8) || MODES[mode].icon, mode, members, judge, rounds, goal: str(raw.goal, 600), projectId: str(raw.projectId, 40), updated: Number(raw.updated) || Date.now() };
  }

  /** Vai trong chế độ Làm – duyệt: người làm = thành viên đầu; người duyệt = judge, không có thì thành viên thứ hai. */
  const loopRoles = (g) => ({ maker: g.members[0], reviewer: g.judge || g.members[1] });

  const cut = (s, n = LIMITS.outChars) => { const t = String(s || ''); return t.length > n ? t.slice(0, n) + '\n…(đã cắt bớt)' : t; };
  const head = (g, task) => `Việc của nhóm "${g.name}"${g.goal ? ` (mục tiêu: ${g.goal})` : ''}:\n${task}`;

  /** Lời giao việc cho từng thành viên theo chế độ. */
  function memberTask(g, task, o = {}) {
    const base = head(g, task);
    if (g.mode === 'sequential') return o.prev ? `${base}\n\nBạn là bước ${o.index + 1}/${g.members.length} trong dây chuyền. Kết quả của bước trước (${o.prevName}):\n<<<\n${cut(o.prev)}\n>>>\nLàm tiếp phần của bạn theo vai trò, trả về kết quả hoàn chỉnh (không chỉ nhận xét).` : `${base}\n\nBạn là bước 1/${g.members.length}. Làm phần của bạn theo vai trò; bước sau sẽ dùng kết quả này.`;
    if (g.mode === 'parallel') return `${base}\n\nCác agent khác đang làm cùng lúc. Trả lời theo đúng góc nhìn / vai trò của bạn, gọn và cụ thể.`;
    if (g.mode === 'loop') return o.feedback ? `${base}\n\nBản trước của bạn:\n<<<\n${cut(o.prev)}\n>>>\nNgười duyệt góp ý (vòng ${o.round}):\n<<<\n${cut(o.feedback, 3000)}\n>>>\nSửa theo góp ý, trả về bản hoàn chỉnh mới.` : `${base}\n\nLàm bản đầu tiên, hoàn chỉnh. Sẽ có người duyệt chấm.`;
    if (g.mode === 'debate') {
      if (!o.others || !o.others.length) return `${base}\n\nĐây là cuộc tranh luận nhiều agent. Vòng 1: nêu quan điểm và lý lẽ của bạn theo vai trò, ngắn gọn, có dẫn chứng.`;
      return `${base}\n\nVòng ${o.round}/${g.rounds}. Ý của bạn ở vòng trước:\n<<<\n${cut(o.mine, 3000)}\n>>>\nÝ của các agent khác:\n${o.others.map((x) => `[${x.name}]\n${cut(x.text, 2500)}`).join('\n\n')}\n\nPhản biện điểm yếu của ý khác, thừa nhận điểm đúng, rồi nêu quan điểm đã cập nhật của bạn.`;
    }
    return base;
  }
  /** Lời nhờ người duyệt chấm bản làm (Làm – duyệt). */
  function reviewTask(g, task, draft, round) {
    return `${head(g, task)}\n\nBạn là người duyệt (vòng ${round}/${g.rounds}). Bản cần duyệt:\n<<<\n${cut(draft)}\n>>>\nNếu đã đạt yêu cầu, dòng đầu ghi đúng "ĐẠT" rồi một câu lý do. Nếu chưa, dòng đầu ghi "CHƯA ĐẠT" rồi liệt kê góp ý cụ thể để sửa.`;
  }
  /** Đọc kết luận của người duyệt. */
  function verdict(text) {
    const t = String(text || '').trim(); const first = t.split('\n')[0].normalize('NFC').toUpperCase();
    const pass = /^\W*(ĐẠT|DAT|PASS|OK|APPROVED)\b/.test(first) && !/CHƯA|CHUA|KHÔNG|KHONG|NOT/.test(first);
    if (pass) return { pass, feedback: '' };
    const lines = t.split('\n'); const VERD = /^[\s*#>_"'.:!-]*(CHƯA ĐẠT|CHUA DAT|KHÔNG ĐẠT|NOT PASS)[\s*_.:!-]*/i;
    const fb = VERD.test(lines[0]) && !lines[0].replace(VERD, '').trim() ? lines.slice(1).join('\n') : t.replace(VERD, '');
    return { pass, feedback: fb.trim() || t };
  }
  /** Lời nhờ người tổng hợp (song song, tranh luận). */
  function mergeTask(g, task, outputs) {
    const kind = g.mode === 'debate' ? 'các quan điểm sau vòng tranh luận cuối' : 'kết quả của các agent làm song song';
    return `${head(g, task)}\n\nBạn là người tổng hợp. Dưới đây là ${kind}:\n\n${outputs.map((x) => `[${x.name}]\n${cut(x.text, 4000)}`).join('\n\n')}\n\n${g.mode === 'debate' ? 'Chốt kết luận: điểm các bên đồng ý, điểm còn khác và lựa chọn khuyên dùng kèm lý do.' : 'Gộp thành một câu trả lời hoàn chỉnh cho việc trên: giữ ý hay của từng bên, bỏ trùng, chỉ ra chỗ mâu thuẫn nếu có.'}`;
  }
  /** Không có người tổng hợp / model: ghép kết quả kèm tên. */
  const joinOutputs = (outputs) => outputs.map((x) => `### ${x.name}\n${x.text}`).join('\n\n');

  /** Mô tả ngắn cho danh sách / lệnh. */
  function describe(g, nameOf) {
    const n = (id) => (nameOf && nameOf(id)) || id;
    const who = g.mode === 'loop' ? `${n(loopRoles(g).maker)} làm, ${n(loopRoles(g).reviewer)} duyệt, tối đa ${g.rounds} vòng` : g.members.map(n).join(g.mode === 'sequential' ? ' → ' : ', ') + (g.mode === 'debate' ? `, ${g.rounds} vòng` : '') + (g.judge && g.mode !== 'sequential' ? `; tổng hợp: ${n(g.judge)}` : '');
    return `${MODES[g.mode].label}: ${who}`;
  }

  return { MODES, LIMITS, cleanGroup, loopRoles, memberTask, reviewTask, verdict, mergeTask, joinOutputs, describe };
});
