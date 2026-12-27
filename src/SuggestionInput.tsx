import { useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLanguage } from './i18n';

export type Suggestion = { id: string; label: string; search?: string; summary?: string };

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function SuggestionInput({ label, value, displayValue, options, write, choose, placeholder, help, error, className, empty }: {
  label: string; value: string; displayValue?: string; options: Suggestion[]; write: (value: string) => void; choose: (option: Suggestion) => void;
  placeholder?: string; help?: string; error?: string; className?: string; empty?: string;
}) {
  const { t } = useLanguage();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(-1);
  const query = normalize(filter);
  const results = options.filter((option) => normalize(option.search ?? option.label).includes(query));

  function show(filter: string) {
    setFilter(filter);
    setActive(-1);
    setOpen(true);
  }

  function select(option: Suggestion) {
    choose(option);
    if (displayValue !== undefined) input.current?.blur();
    setOpen(false);
  }

  return <div className={['suggestion-field', className].filter(Boolean).join(' ')}>
    <label htmlFor={id}>{label}</label>
    <div className="suggestion-control" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <div className="suggestion-input">
        <input ref={input} id={id} required role="combobox" autoComplete="off" aria-autocomplete="list" placeholder={placeholder}
          aria-invalid={Boolean(error) || undefined} aria-describedby={error ? id + '-error' : help ? id + '-help' : undefined}
          aria-expanded={open} aria-controls={id + '-options'} title={displayValue} value={editing ? value : displayValue ?? value}
          aria-activedescendant={open && results[active] ? id + '-' + active : undefined}
          onFocus={() => { setEditing(true); show(''); }} onBlur={() => setEditing(false)}
          onChange={(event) => { write(event.target.value); show(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (!open) {
                show('');
                setActive(event.key === 'ArrowDown' ? 0 : options.length - 1);
                return;
              }
              const next = Math.max(0, Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
              setActive(next);
              document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' });
            }
            if (event.key === 'Enter' && open && results[active]) {
              event.preventDefault();
              select(results[active]);
            }
            if (event.key === 'Escape' && open) {
              event.preventDefault();
              setOpen(false);
            }
          }} />
        <button type="button" className="icon-button" aria-label={t('展开{label}列表', { label })} aria-expanded={open}
          onMouseDown={(event) => event.preventDefault()} onClick={() => {
            if (open) setOpen(false);
            else { input.current?.focus(); show(''); }
          }}><ChevronDown size={15} /></button>
      </div>
      {open && <div className="suggestion-menu">
        <ul id={id + '-options'} role="listbox" aria-label={label}>
          {results.map((option, index) => <li key={option.id} id={id + '-' + index} role="option" aria-selected={index === active}
            onMouseDown={(event) => event.preventDefault()} onClick={() => select(option)}>{option.label}
            {option.summary && <small className="model-summary">{option.summary}</small>}
          </li>)}
        </ul>
        {results.length === 0 && <p>{empty ?? t('无匹配项，可使用输入的名称。')}</p>}
      </div>}
    </div>
    {error ? <p id={id + '-error'} className="device-editor-field-error">{error}</p>
      : help && <p id={id + '-help'} className="device-editor-help">{help}</p>}
  </div>;
}
