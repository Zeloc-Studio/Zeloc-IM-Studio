import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { stageIviResources } from './ivi-resources.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Zeloc I&M Studio Windows x64 installer on Windows with x64 Node.js.');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const installer = join(root, 'src-tauri', 'installer');
// Rust 运行时诊断可能内嵌编译机的绝对路径。保留已有编译选项，用单元分隔符支持含空格的目录。
const rustFlags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f')
  ?? (process.env.RUSTFLAGS || '').split(/ +/).filter(Boolean);
const remap = (path, label) => {
  const flag = '--remap-path-prefix=' + path + '=/build/' + label;
  if (!rustFlags.includes(flag)) rustFlags.push(flag);
};
for (const slash of [sep, '/']) {
  remap(homedir().split(sep).join(slash), 'home');
  remap(join(root, '.').replace(/[\\/]+$/, '').split(sep).join(slash), 'project');
}
process.env.CARGO_ENCODED_RUSTFLAGS = rustFlags.join('\x1f');

const { productName, version } = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const filename = `Zeloc-IM-Studio_${version}_x64-setup.exe`;
const destination = join(root, filename);
const target = 'x86_64-pc-windows-msvc';
const payload = join(root, 'src-tauri', 'target', target, 'release', 'bundle', 'nsis', `${productName}_${version}_x64-setup.exe`);
const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
// 公开构建默认仅带索引。不能复用旧 NSIS，因为旧包可能内嵌驱动和规范。
const withIvi = args.includes('--with-ivi');
if (args.includes('--wrap-only')) throw new Error('Rebuild NSIS to verify all bundled resources.');
if (withIvi && args.includes('--without-ivi')) throw new Error('Conflicting IVI options.');
if (withIvi) console.warn('Local build with vendor files. Review redistribution terms before sharing.');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const cargo = readFileSync(join(root, 'src-tauri', 'Cargo.toml'), 'utf8');
const cargoLock = readFileSync(join(root, 'src-tauri', 'Cargo.lock'), 'utf8');
const versions = [manifest.version, lock.version, lock.packages[''].version,
  cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1],
  cargoLock.match(/\[\[package\]\]\r?\nname = "labdeck"\r?\nversion = "([^"]+)"/)?.[1]];
if (versions.some((item) => item !== version)) throw new Error('Synchronize the package, Tauri and Cargo versions before packaging.');

function run(executable, arguments_) {
  const result = spawnSync(executable, arguments_, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} failed with exit code ${result.status}`);
}

if (existsSync(destination)) throw new Error(`Move the existing release before packaging: ${destination}`);
if (!existsSync(compiler)) throw new Error('The Windows .NET Framework C# compiler is required.');
if (args.some((arg) => !['--with-ivi', '--without-ivi', '--cached-webview'].includes(arg))) {
  throw new Error('Use --with-ivi, --cached-webview or --without-ivi.');
}

const cache = join(root, '.packaging-cache');
mkdirSync(cache, { recursive: true });
// Build children share a project-local temporary directory, including PyInstaller and NSIS.
const temporary = join(cache, 'temp');
mkdirSync(temporary, { recursive: true });
process.env.TEMP = temporary;
process.env.TMP = temporary;
const staging = mkdtempSync(join(cache, 'setup-'));
try {
  const info = join(staging, 'Version.cs');
  const output = join(staging, filename);
  const { resources } = stageIviResources(root, staging, (url, file) => {
    const curl = join(process.env.SystemRoot, 'System32', 'curl.exe');
    run(curl, ['--fail', '--location', '--retry', '2', '--max-time', '120', '--output', file, url]);
  }, {
    withIvi,
    fetchStandards: () => run('py', ['-3', join(root, 'scripts', 'fetch-ivi-standards.py')]),
  });
  const sources = ['SetupProgram.cs', 'SetupWindow.cs', 'LicenseText.cs'].map((file) => join(installer, file));
  const compilerOptions = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
    `/win32icon:${join(root, 'src-tauri', 'icons', 'icon.ico')}`,
    `/resource:${join(root, 'src', 'assets', 'zeloc-logo.png')},Zeloc.Logo.png`];
  writeFileSync(info, `using System.Reflection;\n[assembly: AssemblyTitle("${productName}")]\n[assembly: AssemblyVersion("${version}.0")]\n`);
  delete process.env.ZELOC_USBTMC_SHA256;
  const licenses = [`/resource:${join(root, 'LICENSE')},Zeloc.MPL.txt`];
  if (withIvi) {
    run('py', ['-3', join(root, 'scripts', 'prepare-usbtmc.py')]);
    const usbResource = file => `/resource:${join(cache, 'driver-sources', 'USBTMC', file)},Zeloc.Usb.${file}`;
    // 外层只需要展示原厂许可。USB 驱动和安装逻辑只编入客户端的助手。
    licenses.push('/define:LABDECK_BUNDLED_IVI', usbResource('EULA.rtf'));
    {
      const helper = join(staging, 'ZelocUsbTmc.exe');
      const usb = ['ausbtmc.inf', 'ausbtmc.cat', 'amd64/ausbtmc.sys', 'EULA.rtf'].map(usbResource);
      run(compiler, [...compilerOptions, '/define:LABDECK_USBTMC', `/win32manifest:${join(installer, 'setup.manifest')}`,
        ...usb, `/out:${helper}`, info, ...sources, join(installer, 'UsbDevices.cs'), join(installer, 'UsbTmc.cs')]);
      process.env.ZELOC_USBTMC_SHA256 = createHash('sha256').update(readFileSync(helper)).digest('hex');
      resources[relative(join(root, 'src-tauri'), helper).split(sep).join('/')] = 'IVI/ZelocUsbTmc.exe';
    }
  }
  {
    const uninstallUI = join(staging, 'LabDeckUninstall.exe');
    run(compiler, [...compilerOptions, '/define:LABDECK_UNINSTALL', `/out:${uninstallUI}`, info, ...sources]);
    const config = join(staging, 'bundle.json');
    const bundle = { useLocalToolsDir: true, resources };
    // 无法访问微软重定向服务时，可显式指定已核验的 x64 离线包。
    if (args.includes('--cached-webview')) {
      const runtime = join(root, 'src-tauri', 'target', '.tauri', 'x64', 'dce095bb-66f3-4fd6-b0f0-fe4592ee7bc4',
        'MicrosoftEdgeWebView2RuntimeInstallerX64.exe');
      const hash = createHash('sha256').update(readFileSync(runtime)).digest('hex');
      if (hash !== '3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac') {
        throw new Error('Unexpected WebView2 x64 offline installer hash.');
      }
      process.env.LABDECK_OFFLINE_WEBVIEW = runtime;
      bundle.windows = { webviewInstallMode: { type: 'skip' } };
    } else delete process.env.LABDECK_OFFLINE_WEBVIEW;
    writeFileSync(config, JSON.stringify({ bundle }));
    process.env.LABDECK_UNINSTALL_UI = uninstallUI;
    run(process.execPath, [require.resolve('@tauri-apps/cli/tauri.js'), 'build', '--bundles', 'nsis',
      '--ci', '--no-sign', '--target', target, '--config', config]);
  }
  run(compiler, [...compilerOptions, `/win32manifest:${join(installer, 'setup.manifest')}`,
    ...licenses, `/resource:${payload},LabDeck.Payload`,
    `/out:${output}`, info, ...sources]);
  renameSync(output, destination);
  console.log(destination);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
