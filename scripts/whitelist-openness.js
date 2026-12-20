const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ALLOW_LIST_KEY = 'HKLM:\\SOFTWARE\\Siemens\\Automation\\Openness\\AllowList\\TiaAutomation.Bridge.exe';

function collectPaths() {
  const candidates = new Set(process.argv.slice(2).map((item) => path.resolve(item)));
  const root = path.resolve(__dirname, '..');
  candidates.add(path.join(root, 'bin', 'TiaAutomation.Bridge.exe'));
  const extensionRoots = [
    path.join(os.homedir(), '.vscode', 'extensions'),
    path.join('D:', 'Microsoft VS Code', 'extensions', 'extensions'),
  ];
  for (const dir of extensionRoots) {
    if (!fs.existsSync(dir)) {
      continue;
    }
    for (const name of fs.readdirSync(dir)) {
      if (!/^weixiqi\.tia-automation-/i.test(name)) {
        continue;
      }
      const exe = path.join(dir, name, 'bin', 'TiaAutomation.Bridge.exe');
      if (fs.existsSync(exe)) {
        candidates.add(exe);
      }
    }
  }
  return [...candidates].filter((item) => fs.existsSync(item));
}

function quotePowerShell(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildScript(exePath) {
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = ${quotePowerShell(ALLOW_LIST_KEY)}
$pathValue = ${quotePowerShell(exePath)}
$item = Get-Item -LiteralPath $pathValue
$dateValue = $item.LastWriteTimeUtc.ToString('yyyy/MM/dd HH:mm:ss.fff', [System.Globalization.CultureInfo]::InvariantCulture)
$sha = [System.Security.Cryptography.SHA256]::Create()
$stream = [System.IO.File]::OpenRead($pathValue)
try {
  $hashValue = [Convert]::ToBase64String($sha.ComputeHash($stream))
} finally {
  $stream.Close()
  $sha.Dispose()
}
if (-not (Test-Path $root)) {
  New-Item -Path $root -Force | Out-Null
}
$entries = @(Get-ChildItem $root -ErrorAction SilentlyContinue)
foreach ($entry in $entries) {
  $props = Get-ItemProperty $entry.PSPath
  if ($props.Path -eq $pathValue -and $props.DateModified -eq $dateValue -and $props.FileHash -eq $hashValue) {
    Write-Output ('EXISTS ' + $pathValue)
    exit 0
  }
}
$max = -1
foreach ($entry in $entries) {
  $name = $entry.PSChildName
  if ($name -eq 'Entry') {
    if ($max -lt 0) { $max = 0 }
  } elseif ($name -match '^Entry \\((\\d+)\\)$') {
    $n = [int]$Matches[1]
    if ($n -gt $max) { $max = $n }
  }
}
$newName = 'Entry'
if ($max -ge 0) {
  $newName = 'Entry (' + ($max + 1) + ')'
}
$sub = Join-Path $root $newName
New-Item -Path $sub -Force | Out-Null
New-ItemProperty -Path $sub -Name Path -Value $pathValue -PropertyType String -Force | Out-Null
New-ItemProperty -Path $sub -Name DateModified -Value $dateValue -PropertyType String -Force | Out-Null
New-ItemProperty -Path $sub -Name FileHash -Value $hashValue -PropertyType String -Force | Out-Null
Write-Output ('ADDED ' + $pathValue + ' -> ' + $newName)
`;
}

function whitelist(exePath) {
  if (!fs.existsSync(exePath)) {
    return { ok: false, error: `文件不存在: ${exePath}` };
  }
  const script = buildScript(exePath);
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true }
  );
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (result.status !== 0) {
    return { ok: false, error: output || `powershell exit ${result.status}` };
  }
  return { ok: true, message: output || 'OK' };
}

if (require.main === module) {
  const paths = collectPaths();
  if (paths.length === 0) {
    console.log('[openness] 未找到 TiaAutomation.Bridge.exe');
  } else {
    let failed = false;
    for (const exePath of paths) {
      const result = whitelist(exePath);
      if (result.ok) {
        console.log(`[openness] ${result.message}`);
      } else {
        failed = true;
        console.error(`[openness] 写入 Openness 白名单失败 (${exePath}): ${result.error}`);
      }
    }
    if (failed) {
      process.exitCode = 1;
    }
  }
}

module.exports = { whitelist, buildScript, ALLOW_LIST_KEY };
