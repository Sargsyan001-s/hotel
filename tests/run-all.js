/**
 * Полный прогон всех тестов Life on Earth для демонстрации.
 * Запуск: npm run test:all
 *
 * Требования:
 *  1) PostgreSQL с БД life_on_earth и логикой
 *  2) npm start  (ядро на :3000)
 *  3) опционально: npm run backup-service
 */
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');

const suites = [
  { name: 'SQL unit', cmd: 'npm', args: ['run', 'test:sql'] },
  { name: 'API / функциональные', cmd: 'npm', args: ['test'] },
  { name: 'Безопасность', cmd: 'npm', args: ['run', 'test:security'] },
  { name: 'Отказоустойчивость', cmd: 'npm', args: ['run', 'test:resilience'] },
  { name: 'Нагрузка', cmd: 'npm', args: ['run', 'test:load'] }
];

function runOne(suite) {
  return new Promise((resolve) => {
    console.log(`\n########## ${suite.name} ##########`);
    const child = spawn(suite.cmd, suite.args, {
      cwd: root,
      shell: true,
      stdio: 'inherit',
      env: process.env
    });
    child.on('exit', (code) => resolve({ name: suite.name, code: code || 0 }));
  });
}

async function main() {
  console.log('Life on Earth — полный набор тестов');
  console.log('Убедитесь, что сервер запущен: npm start\n');

  const summary = [];
  for (const suite of suites) {
    summary.push(await runOne(suite));
  }

  console.log('\n========== СВОДКА ДЛЯ ПРЕПОДАВАТЕЛЯ ==========');
  for (const s of summary) {
    console.log(`${s.code === 0 ? 'PASS' : 'FAIL'} — ${s.name}`);
  }
  const failed = summary.filter((s) => s.code !== 0).length;
  console.log(failed ? `\nПровалено сюитов: ${failed}` : '\nВсе сюиты пройдены.');
  process.exit(failed ? 1 : 0);
}

main();
