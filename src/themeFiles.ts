import { invoke, isTauri } from '@tauri-apps/api/core';
import { downloadFile } from './model';

type ThemeFile = { path: string; contents: string };
const pickerOptions = {
  id: 'zeloc-themes',
  types: [{ description: 'Zeloc I&M Studio', accept: { 'application/json': ['.json'] } }],
};
type BrowserPickers = {
  showOpenFilePicker?: (options: typeof pickerOptions) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: typeof pickerOptions & { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

export function themeDirectory() {
  return isTauri() ? invoke<string>('theme_directory') : Promise.resolve('');
}

export function needsFileInput() {
  return !isTauri() && !(window as BrowserPickers).showOpenFilePicker;
}

export async function openThemeFile(file?: File): Promise<ThemeFile | null> {
  if (isTauri()) return invoke<ThemeFile | null>('open_theme_file');
  if (!file) {
    const [handle] = await (window as BrowserPickers).showOpenFilePicker!(pickerOptions);
    if (!handle) return null;
    file = await handle.getFile();
  }
  if (file.size > 1024 * 1024) throw new Error('Theme exceeds 1 MiB');
  return { path: file.name, contents: await file.text() };
}

export async function saveThemeFile(name: string, contents: string): Promise<string | null> {
  const filename = 'Zeloc-' + name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-') + '.json';
  if (isTauri()) return invoke<string | null>('save_theme_file', { filename, contents });
  // 网页演示优先使用浏览器的文件对话框，只有不支持时才走普通下载。
  const browser = window as BrowserPickers;
  if (!browser.showSaveFilePicker) {
    downloadFile(filename, contents, 'application/json');
    return filename;
  }
  const handle = await browser.showSaveFilePicker({ ...pickerOptions, suggestedName: filename });
  const writer = await handle.createWritable();
  try {
    await writer.write(contents);
    await writer.close();
    return handle.name;
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}
