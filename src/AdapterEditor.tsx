import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Download, Upload } from 'lucide-react';
import { adapterSchema, fitsAdapter, type Adapter, type ModelId } from './adapterCore';
import { message, useLanguage, type UiMessage } from './i18n';
import { downloadFile } from './model';

const limit = 128 * 1024;
const editorStyle: CSSProperties = {
  display: 'block', width: '100%', resize: 'vertical', padding: '8px', marginBlock: '8px',
  color: 'var(--text)', background: 'var(--panel)', border: '1px solid var(--line)', lineHeight: 1.5,
};
const format = (adapter: Adapter) => JSON.stringify(adapter, null, 2);

// 编辑、导入和保存复用同一校验入口。留空表示取消档案覆盖。
export function validateAdapterText(text: string, device: ModelId): { adapter?: Adapter; error?: UiMessage } {
  if (!text.trim()) return {};
  if (new TextEncoder().encode(text).length > limit) return { error: message('映射大小不能超过 128 KiB。') };
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (error) {
    const at = error instanceof SyntaxError && /line (\d+) column (\d+)/i.exec(error.message);
    return { error: at ? message('JSON 第 {line} 行第 {column} 列附近格式有误。', { line: at[1], column: at[2] })
      : message('JSON 格式有误，请检查引号、逗号和括号。') };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: message('映射文件须为单个 JSON 对象。') };
  const result = adapterSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path.map(p => typeof p === 'number' ? '[' + p + ']' : '.' + String(p)).join('');
    const field = issue.code === 'unrecognized_keys' ? '.' + issue.keys[0] : '';
    return { error: message('请核对映射字段 {path} 的格式或取值。', { path: ('$' + path + field).slice(0, 120) }) };
  }
  if (!fitsAdapter(result.data, device)) return { error: message('映射的仪器类别、品牌或型号与当前档案不匹配。') };
  return { adapter: result.data };
}

export function AdapterEditor({ device, text, change, builtin }: {
  device: ModelId; text: string; change: (text: string) => void; builtin?: Adapter;
}) {
  const { t, localized } = useLanguage();
  const help = useId();
  const status = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const [failure, setFailure] = useState<UiMessage>();
  const [loading, setLoading] = useState(false);
  const { kind, vendor, model } = device;
  const { adapter, error } = useMemo(() => validateAdapterText(text, { kind, vendor, model }), [text, kind, vendor, model]);
  const selected = error ? undefined : adapter ?? builtin;
  const revision = useRef(0);
  useEffect(() => {
    setFailure(undefined);
    setLoading(false);
    // 防止慢速文件读取结束后覆盖用户已切换的型号或新输入。
    return () => { revision.current++; };
  }, [kind, vendor, model, text]);

  async function importFile(file: File) {
    if (file.size > limit) { setFailure(message('映射大小不能超过 128 KiB。')); return; }
    const ticket = ++revision.current;
    setLoading(true);
    setFailure(undefined);
    try {
      const contents = await file.text();
      if (ticket !== revision.current) return;
      const result = validateAdapterText(contents, device);
      if (!result.adapter) { setFailure(result.error ?? message('映射文件须为单个 JSON 对象。')); return; }
      change(contents);
    } catch {
      if (ticket === revision.current) setFailure(message('无法读取映射文件。'));
    } finally {
      if (ticket === revision.current) setLoading(false);
    }
  }

  return <details className="device-editor-commands" data-adapter-editor>
    <summary>{t('功能映射（JSON）')}{text.trim() ? ' · ' + t('自定义映射') : builtin ? ' · ' + t('内置') : ''}</summary>
    <p id={help} className="device-editor-help">{t('仅导入可信的单项映射。校验只检查格式和档案匹配，使用前请对照手册核对指令。')}</p>
    {builtin && <details className="device-editor-commands">
      <summary>{t('查看内置映射')} · {builtin.id}</summary>
      <textarea className="mono" style={editorStyle} aria-label={t('查看内置映射')} rows={8} readOnly value={format(builtin)} />
    </details>}
    <div className="device-editor-resources">
      {builtin && !text.trim() && <button type="button" className="text-button" disabled={loading}
        onClick={() => { change(format(builtin)); editor.current?.focus(); }}>{t('编辑内置副本')}</button>}
      <label className="button file-button"><Upload size={14} />{t('导入 JSON')}
        <input type="file" accept=".json,application/json" aria-label={t('导入 JSON')} disabled={loading}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importFile(file);
          }} />
      </label>
      <button type="button" className="button" disabled={!selected || loading} onClick={() => {
        if (!selected) return;
        const pretty = format(selected) + '\n';
        // 贴近大小上限的紧凑 JSON 加入缩进后可能超过重新导入的上限。
        const json = new TextEncoder().encode(pretty).length <= limit ? pretty : text;
        downloadFile('adapter-' + selected.id + '.json', json, 'application/json;charset=utf-8');
      }}><Download size={14} />{t('导出 JSON')}</button>
      {!!text.trim() && <button type="button" className="text-button" disabled={loading} onClick={() => change('')}>
        {t(builtin ? '恢复内置映射' : '清除自定义映射')}</button>}
    </div>
    {failure && <p role="alert" className="device-editor-field-error">{t('导入未完成，当前映射保持不变。')} {localized(failure)}</p>}
    <p className="device-editor-help">{t(builtin ? '留空时使用内置映射。修改只影响当前仪器档案。' : '暂无内置映射，可粘贴或导入单项 JSON。')}</p>
    <textarea ref={editor} className="mono" style={editorStyle} aria-label={t('自定义映射')} aria-invalid={!!error} aria-describedby={help + ' ' + status}
      rows={text ? 10 : 3} spellCheck={false} value={text} disabled={loading} onChange={event => change(event.target.value)} />
    <p id={status} role="status" className={error ? 'device-editor-field-error' : 'device-editor-help'} style={{ overflowWrap: 'anywhere' }}>
      {error ? localized(error) : selected && <>
        {t('校验通过 · {read} 项可读 · {write} 项可写', { read: selected.fields.length, write: selected.fields.filter(f => f.write).length })}
        <br />{t('映射来源')} · {selected.source}
      </>}
    </p>
  </details>;
}
