import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import { useLanguage } from './i18n';

export function WindowControls() {
  const { t } = useLanguage();
  const [desktopWindow] = useState(getCurrentWindow);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    const update = () => {
      void desktopWindow.isMaximized().then((value) => {
        if (active) setMaximized(value);
      }).catch(console.error);
    };
    const listener = desktopWindow.onResized(update);
    update();
    return () => {
      active = false;
      void listener.then((unlisten) => unlisten()).catch(console.error);
    };
  }, [desktopWindow]);

  const sizeLabel = t(maximized ? '还原窗口' : '最大化窗口');
  return (
    <div className="window-controls" role="group" aria-label={t('窗口操作')}>
      <button type="button" title={t('最小化窗口')} aria-label={t('最小化窗口')}
        onClick={() => void desktopWindow.minimize().catch(console.error)}>
        <Minus size={16} />
      </button>
      <button type="button" title={sizeLabel} aria-label={sizeLabel}
        onClick={() => void desktopWindow.toggleMaximize().catch(console.error)}>
        {maximized ? <Copy size={13} /> : <Square size={13} />}
      </button>
      <button className="window-close" type="button" title={t('关闭窗口')} aria-label={t('关闭窗口')}
        onClick={() => void desktopWindow.close().catch(console.error)}>
        <X size={16} />
      </button>
    </div>
  );
}
