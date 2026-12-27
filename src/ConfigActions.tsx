import { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Dialog } from './Dialog';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage } from './i18n';

export function ConfigActions({ exportConfig, importConfig }: {
  exportConfig: (() => void) | undefined; importConfig: (contents: string) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={() => { setFailed(false); setOpen(true); }}>{t('配置迁移')}</button>
    {open && <Dialog title={t('配置迁移')} className="config-dialog" close={() => setOpen(false)}>
      <p>{t('导入将新建配置副本。工作台和工作流会同时恢复关联的设备档案。')}</p>
      <div className="modal-actions">
        <label className="button file-button"><Upload size={14} />{t('导入配置')}
          <input type="file" accept=".json,application/json" aria-label={t('导入配置')} onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            try { await finishBeforeExit(file.text().then(importConfig)); setOpen(false); }
            catch { setFailed(true); }
          }} />
        </label>
        <button className="button" type="button" disabled={!exportConfig} onClick={exportConfig}><Download size={14} />{t('导出配置')}</button>
      </div>
      {failed && <p className="form-error" role="alert">{t('配置文件无效，或与当前页面的配置类型不匹配。')}</p>}
    </Dialog>}
  </>;
}
