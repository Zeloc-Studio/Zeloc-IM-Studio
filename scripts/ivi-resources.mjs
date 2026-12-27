import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const snapshot = 'db395f90ea2f39c4179ed05b3346a6c4ee9f2c49';
const assets = JSON.parse(readFileSync(new URL('../src-tauri/ivi-components.json', import.meta.url), 'utf8'));

function matches(file, spec) {
  return existsSync(file) && statSync(file).isFile() && (spec.size == null || statSync(file).size === spec.size) &&
    createHash('sha256').update(readFileSync(file)).digest('hex') === spec.sha256;
}

// 日常开发不依赖离线安装包。完整打包时把精确文件名映射到安装目录的 IVI 子目录。
export function stageIviResources(root, staging, fetchFile, { withIvi = false, fetchStandards } = {}) {
  const resources = {};
  if (withIvi !== true) return { resources };
  const directory = join(root, '.packaging-cache', 'driver-sources');
  mkdirSync(directory, { recursive: true });
  for (const [key, spec] of Object.entries(assets)) {
    const { name } = spec;
    const path = join(staging, name);
    const cached = join(directory, name);
    if (matches(cached, spec)) copyFileSync(cached, path);
    else {
      const folder = key === 'license' ? 'assets/docs' : 'downloads/Shared%20Components';
      const url = 'https://raw.githubusercontent.com/IviFoundation/ivifoundation.github.io/' + snapshot + '/site/' + folder + '/' + name;
      fetchFile(url, path);
      if (!matches(path, spec)) throw new Error(name + ' checksum does not match the pinned IVI release.');
      copyFileSync(path, cached);
    }
    if (!matches(path, spec)) throw new Error(name + ' changed during packaging.');
    resources[relative(join(root, 'src-tauri'), path).split(sep).join('/')] = 'IVI/' + name;
  }

  const standards = JSON.parse(readFileSync(join(root, 'src', 'iviStandards.json'), 'utf8')).filter(s => s.file);
  const names = new Set();
  const source = spec => join(root, '.packaging-cache', 'ivi-specs', spec.file);
  for (const spec of standards) {
    const name = spec.file.toLowerCase();
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.pdf$/.test(spec.file) || names.has(name)
        || !/^[a-f0-9]{64}$/.test(spec.sha256)) throw new Error('Invalid IVI PDF entry: ' + spec.file);
    names.add(name);
  }
  if (standards.some(spec => !existsSync(source(spec)))) fetchStandards();
  for (const spec of standards) {
    const path = join(staging, spec.file);
    copyFileSync(source(spec), path);
    if (!matches(path, { sha256: spec.sha256 })) throw new Error('Invalid IVI PDF checksum: ' + spec.file);
    resources[relative(join(root, 'src-tauri'), path).split(sep).join('/')] = 'IVI/Specifications/' + spec.file;
  }
  return { resources };
}
