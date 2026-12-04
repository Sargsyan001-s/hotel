const { spawn } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const children = ['services/backup-service/index.js', 'server/index.js'].map(file => spawn(process.execPath, [path.join(root, file)], { cwd: root, stdio: 'inherit', env: process.env }));
let stopping = false;
function stop(code) { if (stopping) return; stopping = true; for (const child of children) child.kill('SIGTERM'); setTimeout(() => process.exit(code), 1000); }
for (const child of children) { child.on('error', err => { console.error(err); stop(1); }); child.on('exit', code => stop(code || 1)); }
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
