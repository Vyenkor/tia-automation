const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const testDir = path.join(root, 'test');
const outDir = path.join(root, '.test-dist');

function collectTests(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'fixtures') {
        continue;
      }
      files.push(...collectTests(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      files.push(full);
    }
  }
  return files;
}

const entries = collectTests(testDir);
if (entries.length === 0) {
  console.error('未找到测试文件 test/**/*.test.ts');
  process.exit(1);
}

fs.rmSync(outDir, { recursive: true, force: true });
esbuild.buildSync({
  entryPoints: entries,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  outdir: outDir,
  sourcemap: 'inline',
});

const outputs = entries.map((entry) => {
  const relative = path.relative(testDir, entry).replace(/\.ts$/, '.js');
  return path.join(outDir, relative);
});

const result = spawnSync(process.execPath, ['--test', ...outputs], {
  stdio: 'inherit',
  cwd: root,
});
process.exit(result.status ?? 1);
