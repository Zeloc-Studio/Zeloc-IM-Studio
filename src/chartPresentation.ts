export function chartFont(styles: CSSStyleDeclaration, pixels: number, family: 'mono' | 'ui' = 'mono', weight = 400) {
  const fontFamily = family === 'mono' ? styles.getPropertyValue('--mono').trim() || 'monospace'
    : styles.fontFamily || 'sans-serif';
  return weight + ' ' + pixels + 'px ' + fontFamily;
}

export function fitChartLabel(context: CanvasRenderingContext2D, text: string, width: number) {
  if (context.measureText(text).width <= width) return text;
  if (context.measureText('…').width > width) return '';
  const characters = Array.from(text);
  let low = 0, high = characters.length - 1;
  const shorten = (length: number) => {
    const leading = Math.ceil(length / 2);
    return characters.slice(0, leading).join('') + '…' + characters.slice(characters.length - (length - leading)).join('');
  };
  while (low < high) {
    const length = Math.ceil((low + high) / 2);
    if (context.measureText(shorten(length)).width <= width) low = length;
    else high = length - 1;
  }
  return shorten(low);
}

// 相邻刻度间距很小时，固定五位有效数字会让整条轴显示同一读数。
export function tickPrecision(min: number, max: number, intervals = 4) {
  const step = (max - min) / intervals;
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  if (!(step > 0) || !Number.isFinite(step)) return 5;
  return Math.min(17, Math.max(5, 1 + Math.floor(Math.log10(magnitude)) - Math.floor(Math.log10(step))));
}

type TickLabel = { x: number; text: string };

export function drawHorizontalTickLabels(context: CanvasRenderingContext2D, ticks: TickLabel[], y: number, width: number) {
  if (!ticks.length) return;
  const drawn: { start: number; end: number }[] = [];
  const order = ticks.length >= 2 ? [ticks[0], ticks[ticks.length - 1], ...ticks.slice(1, -1)] : ticks;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const { x, text } of order) {
    const label = fitChartLabel(context, text, width - 8);
    if (!label) continue;
    const half = context.measureText(label).width / 2;
    const center = Math.max(half + 4, Math.min(width - half - 4, x));
    const start = center - half;
    const end = center + half;
    if (drawn.some((tick) => end + 5 > tick.start && start - 5 < tick.end)) continue;
    context.fillText(label, center, y);
    drawn.push({ start, end });
  }
}
