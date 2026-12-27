import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BatchPanel } from './BatchPanel';
import { Dialog } from './Dialog';
import { finishBeforeExit, useExitCancellation } from './DesktopLifecycle';
import type { CommandReply } from './engine';
import { useLanguage } from './i18n';
import { downloadFile, makeId } from './model';
import { useStored } from './storage';
import { TerminalCommandText } from './TerminalCommandInput';
import { executeTerminalScript, invalidPhysicalScriptLine, maxTerminalScriptSize, physicalCommandIssue, restoreTerminalScripts, scriptLines } from './terminalScriptModel';
import type { ScriptLine, ScriptResult, TerminalScript } from './terminalScriptModel';

type RunReview = { name: string; lines: ScriptLine[]; session: string };

export function TerminalScripts({ device, deviceId, target, session, targetMode, physical, canSend, busy, send, setScriptRunning }: {
  device: import('./model').Device;
  deviceId: string;
  target: string;
  session: string;
  targetMode:'physical'|'simulation'|'ivi'|'offline';
  physical: boolean;
  canSend: boolean;
  busy: boolean;
  send: (command: string, timeout?: number) => Promise<CommandReply | undefined>;
  setScriptRunning: (running: boolean) => void;
}) {
  const { t } = useLanguage();
  const [scriptsSaved, setScriptsSaved] = useState(true);
  const [scripts, setScripts] = useStored<TerminalScript[]>('terminalScripts.' + deviceId, () => [], restoreTerminalScripts, setScriptsSaved);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<TerminalScript>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [review, setReview] = useState<RunReview>();
  const [progress, setProgress] = useState<ScriptLine>();
  const [result, setResult] = useState<ScriptResult>();
  const [importFailed, setImportFailed] = useState(false);
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const scriptsBox = useRef<HTMLDetailsElement>(null);
  const scriptLabel = useId();
  const scriptHelp = useId();
  const selected = scripts.find(({ id }) => id === selectedId) ?? scripts[0];
  const selectedText = selected?.text ?? '';
  const lines = useMemo(() => scriptLines(selectedText), [selectedText]);
  const draftError = draft && new TextEncoder().encode(draft.text).byteLength > maxTerminalScriptSize
    ? t('命令脚本不能超过 64 KB。') : undefined;

  useLayoutEffect(() => () => controller.current?.abort(), [session]);
  useExitCancellation(() => controller.current?.abort());

  function saveDraft() {
    if (!draft?.name.trim() || draftError || !scriptLines(draft.text).length) return;
    const item = { ...draft, name: draft.name.trim() };
    setScripts((current) => current.some(({ id }) => id === item.id)
      ? current.map((script) => script.id === item.id ? item : script) : [...current, item]);
    setSelectedId(item.id);
    setDraft(undefined);
  }

  function askToRun() {
    if (!selected || !canSend || busy || !lines.length || controller.current) return;
    setResult(undefined);
    const badLine = physical ? invalidPhysicalScriptLine(lines) : undefined;
    if (badLine) {
      setResult({ status: 'failed', count: 0, line: badLine.line, response: t(physicalCommandIssue(badLine.command, true)) });
      return;
    }
    setReview({ name: selected.name, lines, session });
  }

  async function run() {
    if (!review || review.session !== session || !canSend || busy || controller.current) return;
    const { lines } = review;
    const active = new AbortController();
    controller.current = active;
    setReview(undefined);
    setRunning(true);
    setScriptRunning(true);
    try {
      setResult(await finishBeforeExit(executeTerminalScript(lines, send, active.signal, setProgress)));
    } finally {
      controller.current = undefined;
      setProgress(undefined);
      setRunning(false);
      setScriptRunning(false);
    }
  }

  function exportSelected() {
    if (!selected) return;
    const name = selected.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'instrument-script';
    downloadFile(name + '.txt', selected.text);
  }

  return <><BatchPanel device={device} targetMode={targetMode} session={session} physical={physical} canRun={canSend&&!busy&&!running} send={send}
    script={selectedText} save={text=>{if(scriptsBox.current) scriptsBox.current.open=true;setDraft({id:makeId(),name:'SCPI '+new Date().toLocaleString(),text})}} busy={setScriptRunning}/>
    <details ref={scriptsBox} className="terminal-scripts">
    <summary>{t('脚本管理')}{running && <span> · {t('命令脚本正在运行…')}</span>}</summary>
    <div className="terminal-scripts-content">
      <p className="muted">{t('把多条仪器命令保存为脚本，按行依次发送。应答显示在上方终端记录中。')}</p>
      <div className="terminal-script-tools">
        <label htmlFor={scriptLabel}>{t('已保存的命令脚本')}</label>
        <select id={scriptLabel} value={selected?.id ?? ''} disabled={running || !scripts.length}
          onChange={(event) => { setSelectedId(event.target.value); setResult(undefined); }}>
          {!scripts.length && <option value="">{t('暂无命令脚本')}</option>}
          {scripts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button type="button" className="button" disabled={running}
          onClick={() => setDraft({ id: makeId(), name: '', text: '' })}>{t('新建脚本')}</button>
        <button type="button" className="button" disabled={!selected || running}
          onClick={() => setDraft(selected)}>{t('编辑脚本')}</button>
        <button type="button" className="button" disabled={!selected || running}
          onClick={() => setDeleteOpen(true)}>{t('删除脚本')}</button>
        <label className="button file-button" aria-disabled={running}>{t('导入 TXT')}
          <input type="file" accept=".txt,text/plain" aria-label={t('导入 TXT')} disabled={running}
            onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = '';
              if (!file) return;
              setImportFailed(false);
              try {
                if (file.size > maxTerminalScriptSize) throw new Error('Command file too large');
                const text = await file.text();
                if (!scriptLines(text).length || text.includes('\0')) throw new Error('Invalid command file');
                setDraft({ id: makeId(), name: file.name.replace(/\.txt$/i, ''), text });
              } catch { setImportFailed(true); }
            }} />
        </label>
        <button type="button" className="button" disabled={!selected} onClick={exportSelected}>{t('导出 TXT')}</button>
      </div>
      {importFailed && <p className="form-error" role="alert">{t('无法导入命令，请选择 64 KB 以内且包含指令的纯文本文件。')}</p>}
      {!scriptsSaved && <p className="form-error" role="alert">{t('无法保存脚本库，请在关闭应用前导出需要保留的脚本。')}</p>}
      <div className="terminal-script-tools">
        {running ? <button type="button" className="button" title={t('停止后不再发送下一条，已发出的指令仍会等待应答。')}
          onClick={() => controller.current?.abort()}>{t('停止脚本')}</button>
          : <button type="button" className="button primary" disabled={!lines.length || !canSend || busy}
            onClick={askToRun}>{t('运行脚本')}</button>}
        {progress && <p className="muted" role="status">{t('正在发送第 {line} 行', { line: progress.line })} · <code><TerminalCommandText value={progress.command} /></code></p>}
      </div>
      {result && <p className={result.status === 'failed' ? 'form-error' : 'muted'} role={result.status === 'failed' ? 'alert' : 'status'}>
        {result.status === 'failed' ? t('脚本停在第 {line} 行，已成功发送 {count} 条指令。', { line: result.line, count: result.count })
          : t(result.status === 'completed' ? '脚本已完成，共发送 {count} 条指令。' : '脚本已停止，已成功发送 {count} 条指令。', { count: result.count })}
        {result.status === 'failed' && result.response && (' ' + result.response)}
      </p>}
    </div>
    {draft && <Dialog title={t(scripts.some(({ id }) => id === draft.id) ? '编辑脚本' : '新建脚本')}
      close={() => setDraft(undefined)} className="terminal-script-dialog">
      <form className="editor" data-exit-draft="dirty" onSubmit={(event) => { event.preventDefault(); saveDraft(); }}>
        <label>{t('脚本名称')}<input value={draft.name} required
          onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>{t('脚本指令')}<textarea className="mono" rows={8} value={draft.text} maxLength={maxTerminalScriptSize} aria-describedby={scriptHelp}
          onChange={(event) => setDraft({ ...draft, text: event.target.value })} placeholder={'*IDN?\nREAD?'} /></label>
        <p id={scriptHelp} className={draftError ? 'form-error' : 'muted'}>{draftError ?? t('每行一条仪器命令，空行会跳过。')}</p>
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setDraft(undefined)}>{t('取消')}</button>
          <button type="submit" className="button primary" disabled={!draft.name.trim() || Boolean(draftError) || !scriptLines(draft.text).length}>
            {t('保存脚本')}</button>
        </div>
      </form>
    </Dialog>}
    {deleteOpen && selected && <Dialog title={t('删除脚本')} close={() => setDeleteOpen(false)}>
      <p>{t('删除脚本「{name}」？', { name: selected.name })}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setDeleteOpen(false)}>{t('取消')}</button>
        <button type="button" className="button danger" onClick={() => {
          setScripts((current) => current.filter(({ id }) => id !== selected.id));
          setSelectedId('');
          setResult(undefined);
          setDeleteOpen(false);
        }}>{t('删除脚本')}</button>
      </div>
    </Dialog>}
    {review && <Dialog title={t('确认运行命令脚本')} close={() => setReview(undefined)} className="terminal-script-dialog">
      <p>{t('目标仪器')} · <strong>{target}</strong>{' · '}{t(physical ? '实机' : '模拟环境')}</p>
      {review.session !== session || !canSend
        ? <p className="form-error" role="alert">{t('仪器连接状态已更改，请关闭并重新选择运行。')}</p>
        : <p className="muted">{t(physical ? '以下指令将发送至实机。请核对每一条指令及其对仪器的影响。' : '以下指令将依次发送至模拟仪器。')}</p>}
      <p className="muted">{t('停止后不再发送下一条，已发出的指令仍会等待应答。')}</p>
      <h3>{review.name}</h3>
      <pre className="terminal-script-review mono">{review.lines.map(({ line, command }, index) =>
        <span key={line}>{index > 0 && '\n'}{line + '  '}<TerminalCommandText value={command} /></span>)}</pre>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setReview(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={review.session !== session || !canSend || busy}
          onClick={() => void run()}>{t('确认运行')}</button>
      </div>
    </Dialog>}
  </details></>;
}
