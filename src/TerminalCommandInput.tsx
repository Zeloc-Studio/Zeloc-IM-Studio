import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useLanguage } from './i18n';
import { terminalSuggestions, terminalTokens } from './terminalSyntax';
import type { TerminalSuggestion } from './terminalSyntax';

export const TerminalCommandText = memo(function TerminalCommandText({ value }: { value: string }) {
  return <>{terminalTokens(value).map(({ text, kind }, index) =>
    <span className={kind ? 'terminal-token-' + kind : undefined} key={index}>{text}</span>)}</>;
});

export function TerminalCommandInput({ value, change, options, describedBy, disabled, placeholder }: {
  value: string; change: (value: string) => void; options: TerminalSuggestion[];
  describedBy?: string; disabled?: boolean; placeholder?: string;
}) {
  const { t } = useLanguage();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [showExact, setShowExact] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => open ? terminalSuggestions(value, options, showExact) : [],
    [open, value, options, showExact]);
  const show = !disabled && matches.length > 0;
  const selectedId = show && matches[active] ? listId + '-' + active : undefined;

  function syncScroll() {
    if (mirror.current && input.current) mirror.current.scrollLeft = input.current.scrollLeft;
  }

  useLayoutEffect(syncScroll, [value]);
  useLayoutEffect(() => {
    if (selectedId) document.getElementById(selectedId)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  function close() {
    setOpen(false);
    setShowExact(false);
    setActive(-1);
  }

  function choose(option: TerminalSuggestion) {
    change(option.value);
    close();
    input.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey && event.code === 'Space') {
      event.preventDefault();
      setShowExact(true);
      setActive(-1);
      setOpen(true);
      return;
    }
    if (event.key === 'Escape' && show) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const candidates = show ? matches : terminalSuggestions(value, options, true);
      if (!candidates.length) return;
      event.preventDefault();
      if (!show) {
        setOpen(true);
        setShowExact(true);
      }
      setActive(event.key === 'ArrowDown' ? (active + 1) % candidates.length
        : active <= 0 ? candidates.length - 1 : active - 1);
      return;
    }
    if (show && matches[active] && (event.key === 'Enter' || event.key === 'Tab' && !event.shiftKey)) {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === 'Enter') {
      close();
    }
  }

  return <div className="terminal-command-editor">
    <span className="terminal-command-mirror" aria-hidden="true" ref={mirror}>
      <TerminalCommandText value={value} />
    </span>
    <input ref={input} className="terminal-command-input" value={value} disabled={disabled} placeholder={placeholder}
      aria-label={t('SCPI 指令')} aria-describedby={describedBy} role="combobox" aria-expanded={show}
      aria-autocomplete="list" aria-controls={show ? listId : undefined} aria-activedescendant={selectedId}
      autoComplete="off" autoCapitalize="off" spellCheck={false} onScroll={syncScroll}
      onChange={(event) => {
        const draft = event.currentTarget.value;
        change(draft);
        setShowExact(false);
        setActive(-1);
        setOpen(Boolean(draft.trim()));
      }}
      onBlur={close} onKeyDown={onKeyDown} />
    {show && <ul className="terminal-command-suggestions" role="listbox" id={listId} aria-label={t('命令补全')}>
      {matches.map((option, index) => <li key={option.value} role="option" aria-selected={active === index}
        id={listId + '-' + index} onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
        <code><TerminalCommandText value={option.value} /></code>
        {option.description && <span>{option.description}</span>}
      </li>)}
    </ul>}
  </div>;
}
