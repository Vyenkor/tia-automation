const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');

function hasSdk(candidate) {
  if (candidate !== 'dotnet' && !fs.existsSync(candidate)) {
    return false;
  }
  const result = spawnSync(candidate, ['--list-sdks'], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim().length > 0;
}

function findDotnet() {
  const candidates = [
    process.env.DOTNET_ROOT && path.join(process.env.DOTNET_ROOT, 'dotnet.exe'),
    'dotnet',
    'C:\\Program Files\\dotnet\\dotnet.exe',
    path.join(os.homedir(), '.dotnet', 'dotnet.exe'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (hasSdk(candidate)) {
      return candidate;
    }
  }
  return null;
}

const dotnet = findDotnet();
if (!dotnet) {
  console.error('未找到 .NET SDK（需要 .NET 8 SDK 构建 bridge），请先安装 .NET SDK。');
  process.exit(1);
}

const tiaLocation = process.env.TIA_PORTAL_LOCATION || 'D:\\TIAV21\\Portal V21';
const csproj = path.join(root, 'bridge', 'TiaAutomation.Bridge.csproj');

const build = spawnSync(
  dotnet,
  ['build', csproj, '-c', 'Release', `-p:TiaPortalLocation=${tiaLocation}`],
  { stdio: 'inherit' }
);
if (build.status !== 0) {
  process.exit(build.status || 1);
}

const outDir = path.join(root, 'bridge', 'bin', 'Release', 'net48');
const dest = path.join(root, 'bin');
fs.mkdirSync(dest, { recursive: true });

for (const name of ['TiaAutomation.Bridge.exe', 'TiaAutomation.Bridge.exe.config']) {
  const src = path.join(outDir, name);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(dest, name));
  }
}

console.log(`bridge 已构建并复制到 ${dest}`);
