// Cổng trống cho máy chủ thử: không dùng số cổng cố định, để các bộ test (kể cả của repo khác) chạy cùng lúc trên một máy không đụng nhau.
const { execFileSync } = require('child_process');
module.exports = () => Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
