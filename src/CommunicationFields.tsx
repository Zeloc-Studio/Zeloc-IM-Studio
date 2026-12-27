import {useState} from 'react';
import {useLanguage} from './i18n';
import {linkNames,isWrite,isSeries,unmanagedWrite,type Communication} from './workflowCommunication';
import {virtualIviClass,virtualIviKeys} from './workflowVirtual';
import type {Device} from './model';
import {CatalogView} from './CatalogView';
import {Dialog} from './Dialog';

export function CommunicationFields({data:d,change,physical,device}:{data:Communication;change:(c:Communication)=>void;physical?:boolean;device?:Device}){
  const {t}=useLanguage();
  const [library,show]=useState(false);
  const edit=(patch:Partial<Communication>)=>change({...d,...patch});
  const op=d.link!;
  const ivi=op.startsWith('ivi');
  const cls=device&&virtualIviClass(device);
  const keys=cls && Object.hasOwn(virtualIviKeys,cls) ? virtualIviKeys[cls as keyof typeof virtualIviKeys] : [];
  const file=op==='read'||op==='write-file';
  const web=op==='post'||op==='get';
  const body=op==='post'||op==='write-file'||op==='ivi-write';
  return <>
    <strong>{t(linkNames[op])}</strong>
    {unmanagedWrite(d) && <small className="workflow-write-note">{t('通用写入可能改变仪器状态或开启输出。结束、停止或超时都不会自动撤销，请自行关断并核对。')}</small>}
    <label>{t(ivi?'IVI 属性键':file?'文件名':web?'请求网址':op==='parse'?'应答文本':'发送文本')}
      <input className="mono" maxLength={1024} value={d.command} onChange={e=>edit({command:e.target.value})}/></label>
    {file&&<small>{t(physical?'默认记录目录下 workflow-io，支持 TXT、CSV、JSON，写入不覆盖。':'模拟文件仅在本次运行中有效，不访问磁盘。')}</small>}
    {ivi&&keys.length>0&&<small className="workflow-virtual-hint">{t('IVI 模拟属性')} · {keys.join(' / ')}</small>}
    {ivi&&<small>{t('实机需要填写驱动定义的通道名。模拟可使用 CH1、CH2 或编号。')}</small>}
    {ivi&&<label>{t('通道或选择器')}<input value={d.channelName??''} onChange={e=>edit({channelName:e.target.value})}/></label>}
    {['query','write','block'].includes(op)&&<button className="button" onClick={()=>show(true)}>{t('仪器命令库')}</button>}
    {['serial','tcp'].includes(op)&&<label><input type="checkbox" checked={d.receive!==false}
      onChange={e=>edit({receive:e.target.checked,decode:'text'})}/>{t('发送后接收一行')}</label>}
    {body&&<>
      {!ivi&&<label><input type="checkbox" checked={!!d.useValue} onChange={e=>edit({useValue:e.target.checked})}/>{t('正文中用 {value} 引用上游数值')}</label>}
      <label>{t(ivi?'属性值':'正文')}<textarea rows={3} maxLength={16384} value={d.body??''} onChange={e=>edit({body:e.target.value})}/></label>
    </>}
    {!isWrite(d)&&<label>{t('应答解析')}<select value={d.decode} onChange={e=>edit({decode:e.target.value as Communication['decode']})}>
      {op==='block'?['byte','i16le','i16be','f32le','f32be'].map(x=><option key={x}>{x}</option>):<>
        <option value="text">{t('仅记日志')}</option><option value="number">{t('单个数值')}</option><option value="list">{t('数值序列')}</option></>}
    </select></label>}
    {d.decode==='number'&&<label>{t('提取列')}<input type="number" min={1} max={65536} value={d.field} onChange={e=>edit({field:+e.target.value})}/></label>}
    {isSeries(d)&&<label>{t('采样间隔 (ms)')}<input type="number" step="any" value={d.intervalMs} onChange={e=>edit({intervalMs:+e.target.value})}/></label>}
    {d.decode!=='text'&&<label>{t('单位')}<input maxLength={24} value={d.unit??''} onChange={e=>edit({unit:e.target.value})}/></label>}
    {!file&&!ivi&&op!=='parse'&&<label>{t('应答超时 ms')}<input type="number" min={50} max={10000} value={d.timeoutMs} onChange={e=>edit({timeoutMs:+e.target.value})}/></label>}
    {op!=='parse'&&!ivi&&!isWrite(d)&&<label>{t(op==='block'?'模拟负载十六进制':'模拟应答')}<textarea rows={2} maxLength={4096} value={d.mock??''} onChange={e=>edit({mock:e.target.value})}/>
      {physical && <small>{t('实机不会使用示例应答。AI 实机预跑在独立的模拟环境中执行。')}</small>}
      {!physical && (op==='block' || web) && <small>{t('此处仅使用示例应答，不会访问实机或网络。')}</small>}
    </label>}
    {library&&<Dialog title={t('仪器命令库')} className="catalog-dialog" close={()=>show(false)}><CatalogView loadCommand={cmd=>{edit({command:cmd});show(false);}}/></Dialog>}
  </>;
}
