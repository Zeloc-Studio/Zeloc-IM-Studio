import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const modulePath = join(root, 'engine', 'worker.py');
const requirements = join(root, 'engine', 'requirements-packaging.txt');
const venv = join(root, '.venv-packaging');
const cache = join(root, '.packaging-cache');
const output = join(root, 'src-tauri', 'binaries');
const windows = process.platform === 'win32';
const pythonInVenv = join(venv, windows ? 'Scripts/python.exe' : 'bin/python');

const targets = {
  win32: { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc', ia32: 'i686-pc-windows-msvc' },
  darwin: { x64: 'x86_64-apple-darwin', arm64: 'aarch64-apple-darwin' },
  linux: { x64: 'x86_64-unknown-linux-gnu', arm64: 'aarch64-unknown-linux-gnu' },
};
const platformNames = {
  amd64: 'x64', x86_64: 'x64', aarch64: 'arm64', arm64: 'arm64', x86: 'ia32', i386: 'ia32', i686: 'ia32',
};

function run(program, args, capture = false) {
  const options = capture ? { encoding: 'utf8' } : { stdio: 'inherit' };
  const result = spawnSync(program, args, { cwd: root, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(program + ' exited with status ' + result.status);
  return result.stdout;
}

function findPython() {
  const candidates = windows ? [['py', '-3'], ['python']] : [['python3'], ['python']];
  for (const [program, ...args] of candidates) {
    const probe = spawnSync(program, [...args, '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
    if (probe.status === 0) return probe.stdout.trim();
  }
  throw new Error('构建模拟引擎需要 Python 3。');
}

function build() {
  const nativeTarget = targets[process.platform]?.[process.arch];
  const requestedTarget = process.env.TAURI_ENV_TARGET_TRIPLE || nativeTarget;
  if (!nativeTarget || requestedTarget !== nativeTarget) {
    throw new Error('请使用与目标平台及架构一致的 Node.js 和 Python 来构建模拟引擎。');
  }

  if (!existsSync(pythonInVenv)) run(findPython(), ['-m', 'venv', venv]);
  const pythonArch = run(pythonInVenv, ['-c', 'import sysconfig; print(sysconfig.get_platform())'], true).trim();
  const arch = pythonArch.split('-').at(-1).toLowerCase();
  const normalizedArch = pythonArch === 'win32' ? 'ia32'
    : pythonArch.endsWith('-universal2') ? process.arch : platformNames[arch];
  if (normalizedArch !== process.arch) throw new Error('Python 架构与构建目标不匹配：' + pythonArch);

  run(pythonInVenv, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', requirements]);
  mkdirSync(cache, { recursive: true });
  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(join(cache, 'engine-'));
  const executableName = 'labdeck-engine' + (windows ? '.exe' : '');
  // Tauri resolves externalBin at build time using the Rust target suffix.
  const destination = join(output, 'labdeck-engine-' + nativeTarget + (windows ? '.exe' : ''));
  try {
    const args = ['-m', 'PyInstaller', '--onefile', '--console', '--noupx', '--name', 'labdeck-engine',
      '--add-data', join(root, 'engine', 'ivi_attributes.json') + ':.',
      '--distpath', staging, '--workpath', join(staging, 'work'), '--specpath', staging];
    // 排除旧虚拟环境残留的 GPIB 模块，LGPL 库在引擎旁独立部署。
    for (const name of ['gpib_ctypes', 'gpib', 'Gpib', 'pyvisa_py.gpib', 'zeroconf', 'libusb_package']) {
      args.push('--exclude-module', name);
    }
    for (const name of ['ifaddr', 'importlib_resources', 'usb.backend.libusb1', 'asyncio', 'ipaddress', 'uuid', 'random']) {
      args.push('--hidden-import', name);
    }
    if (process.platform === 'darwin') args.push('--target-arch', process.arch === 'x64' ? 'x86_64' : 'arm64');
    run(pythonInVenv, [...args, modulePath]);
    run(pythonInVenv, [join(root, 'scripts', 'stage-libraries.py'), join(staging, executableName)]);
    renameSync(join(staging, executableName), destination);
    console.log('Engine ready at ' + destination);
  } finally {
    const stagingPath = realpathSync(staging);
    const cachePath = realpathSync(cache);
    if (dirname(stagingPath) === cachePath && dirname(cachePath) === realpathSync(root)) {
      rmSync(stagingPath, { recursive: true, force: true });
    }
  }
}

try {
  build();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
