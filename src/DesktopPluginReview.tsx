import { useLanguage } from './i18n';
import type { PluginControl, PluginResult } from './desktopPluginControl';

const actions = {
  enable:'启用插件', disable:'停用插件', remove:'卸载插件并删除本地回退副本',
  rollback:'回退插件版本', invoke:'调用插件面板动作', add:'添加插件控件或工作流节点',
} as const;

export function DesktopPluginReview({proposal:p,result}:{proposal:PluginControl;result?:PluginResult}) {
  const {t}=useLanguage();
  return <div className="desktop-ai-review">
    <strong>{t(actions[p.request.action])}</strong>
    {p.detail && <div className="mono">{p.detail}</div>}
    {p.command && <>
      <span>{t(p.simulation?'模拟环境':'实机')}</span>
      <pre className="mono">{p.command}</pre>
    </>}
    {result && <div role={result.ok?'status':'alert'} className={result.ok?'':'form-error'}>
      {t(result.ok?'插件操作已完成':'插件操作失败，请核对插件版本、目标和连接。')}
      {result.response && <pre>{result.response}</pre>}
    </div>}
  </div>;
}
