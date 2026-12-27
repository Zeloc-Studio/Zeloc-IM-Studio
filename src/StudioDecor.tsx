import { useId } from 'react';
import { useLanguage } from './i18n';
import './studioDecor.css';

function tracePoints(samples: number[]) {
  return samples.map((value, index) => (index * 12) + ',' + value).join(' ');
}

// 两条曲线使用设计稿提供的采样点，只参与界面装饰。
const redTrace = tracePoints([
  575.7, 579.0, 581.3, 582.7, 583.1, 582.7, 581.7, 580.4, 579.0, 577.8, 577.0, 576.7,
  577.1, 578.1, 579.6, 581.4, 583.4, 585.3, 586.8, 587.6, 587.5, 586.5, 584.4, 581.3,
  577.2, 572.5, 567.2, 561.9, 556.6, 551.8, 547.7, 544.4, 542.1, 540.7, 540.2, 540.5,
  541.2, 542.3, 543.3, 544.1, 544.4, 544.2, 543.4, 541.9, 539.9, 537.6, 535.2, 533.0,
  531.2, 530.2, 530.0, 530.9, 532.9, 536.0, 539.9, 544.6, 549.7, 555.0, 560.1, 564.8,
  568.8, 572.0, 574.3, 575.7, 576.2, 576.1, 575.5, 574.7, 574.0, 573.6, 573.7, 574.4,
  575.7, 577.7, 580.1, 582.9, 585.7, 588.2, 590.3, 591.6, 591.9, 591.2, 589.4, 586.5,
  582.7, 578.1, 573.2, 568.1, 563.1, 558.6, 554.7, 551.6, 549.5, 548.2, 547.6, 547.7,
  548.1, 548.6, 549.1, 549.1, 548.6, 547.5, 545.7, 543.2, 540.3, 537.2, 534.0, 531.1,
  528.7, 527.2, 526.6, 527.1, 528.8, 531.5, 535.1, 539.5, 544.2, 549.1, 553.9, 558.2,
  561.8,
]);
const blueTrace = tracePoints([
  619.1, 619.8, 619.8, 619.1, 617.7, 615.5, 612.6, 609.1, 605.1, 600.8, 596.5, 592.4,
  588.5, 585.2, 582.6, 580.7, 579.6, 579.3, 579.7, 580.7, 582.1, 583.9, 585.7, 587.6,
  589.3, 590.7, 591.8, 592.5, 592.9, 593.1, 593.2, 593.2, 593.4, 593.8, 594.6, 595.9,
  597.7, 600.0, 602.8, 606.0, 609.4, 612.9, 616.2, 619.3, 621.8, 623.6, 624.7, 624.9,
  624.3, 622.8, 620.5, 617.6, 614.2, 610.6, 606.9, 603.3, 600.0, 597.1, 594.8, 593.0,
  591.8, 591.1, 590.8, 590.8, 590.9, 591.1, 591.1, 590.9, 590.4, 589.6, 588.5, 587.1,
  585.6, 584.0, 582.6, 581.6, 580.9, 580.9, 581.6, 583.0, 585.2, 588.1, 591.6, 595.5,
  599.8, 604.1, 608.2, 612.1, 615.4, 618.0, 619.9, 621.0, 621.3, 620.9, 619.9, 618.3,
  616.4, 614.4, 612.4, 610.6, 609.0, 607.7, 606.8, 606.2, 605.9, 605.8, 605.7, 605.5,
  605.1, 604.3, 603.1, 601.4, 599.2, 596.5, 593.5, 590.2, 586.8, 583.6, 580.7, 578.2,
  576.4,
]);
// 按参考稿绘制方块字标，字形不依赖本机的字体回退。
const wordmark = [
  'M0 0h34v8L12 36h23v9H0v-8L22 9H0z',
  'M41 0h34v9H52v9h19v8H52v10h24v9H41z',
  'M83 0h12v36h22v9H83z',
  'M133 0h20l8 7v31l-8 7h-20l-8-7V7zm3 9v27h14V9z',
  'M176 0h25v9h-21l-3 3v21l3 3h21v9h-25l-10-8V8z',
].join('');
const dockColors = ['red', 'rose', 'magenta', 'purple', 'violet', 'blue', 'cyan', 'neutral'];

function StudioWordmark() {
  const id = useId();
  const gradient = `url(#${id}-gradient)`;
  const grid = `url(#${id}-grid)`;
  return <svg className="studio-wordmark" viewBox="-1 -1 208 52" focusable="false" aria-hidden="true">
    <defs>
      <linearGradient id={id + '-gradient'}>
        <stop offset="0" className="studio-wordmark-start" />
        <stop offset=".51" className="studio-wordmark-mid" />
        <stop offset="1" className="studio-wordmark-end" />
      </linearGradient>
      <pattern id={id + '-grid'} width="4" height="4" patternUnits="userSpaceOnUse">
        <path d="M0 0h4M0 0v4" className="studio-wordmark-grid" fill="none" />
      </pattern>
    </defs>
    <path d={wordmark} className="studio-wordmark-depth" fill={gradient} stroke={gradient} transform="translate(4 4)" fillRule="evenodd" />
    <path d={wordmark} className="studio-wordmark-edge" fill="none" stroke={gradient} transform="translate(2 2)" fillRule="evenodd" />
    <path d={wordmark} className="studio-wordmark-face" fill={gradient} fillRule="evenodd" />
    <path d={wordmark} fill={grid} fillRule="evenodd" />
  </svg>;
}

function TerminalPrompt() {
  return <><span className="studio-dock-user">zeloc@studio</span><span className="studio-dock-path">:~$</span></>;
}

export function StudioBackdrop({ animated }: { animated: boolean }) {
  return <div className="studio-backdrop" data-animated={animated} aria-hidden="true">
    <svg className="studio-backdrop-wave" viewBox="0 0 1440 700" preserveAspectRatio="none" focusable="false">
      <line x1="0" y1="582" x2="1440" y2="582" />
      {[redTrace, blueTrace].map((points, index) => <g key={index} className={index ? 'studio-blue' : 'studio-red'}>
        <polyline className="studio-wave-trace" points={points} />
        {animated && <polyline className="studio-wave-pulse" points={points} pathLength={100} />}
      </g>)}
    </svg>
    <span className="studio-charge studio-charge-side studio-blue">[−]</span>
    <span className="studio-charge studio-charge-side studio-red">[+]</span>
    <span className="studio-charge studio-blue">[−]</span>
    <span className="studio-charge studio-red">[+]</span>
    <span className="studio-charge studio-blue">[−]</span>
  </div>;
}

export function StudioDock({ animated }: { animated: boolean }) {
  const { t } = useLanguage();
  return <div className="studio-dock" data-animated={animated} aria-hidden="true">
    <div className="studio-dock-title">
      <span className="studio-dock-lights"><i /><i /><i /></span>
      <span className="studio-dock-host">zeloc@studio: ~</span>
      <span className="studio-dock-shell">ZSH</span>
    </div>
    <div className="studio-dock-body">
      <div className="studio-dock-prompt"><TerminalPrompt /><strong>neofetch</strong></div>
      <StudioWordmark />
      <dl className="studio-dock-caption">
        <dt>os</dt><dd>Zeloc OS · Studio</dd>
        <dt>focus</dt><dd>{t('仪器测量 · 智能电子')}</dd>
      </dl>
      <div className="studio-dock-palette">{dockColors.map((color) => <i key={color} data-color={color} />)}</div>
      <div className="studio-dock-prompt"><TerminalPrompt /><i className="studio-dock-caret" /></div>
    </div>
  </div>;
}
