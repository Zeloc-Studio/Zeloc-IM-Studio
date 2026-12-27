const columns = 320;
const height = 34;
type Trace = (x: number) => number;

function dotTrace(trace: Trace) {
  return Array.from({ length: columns }, (_, x) => {
    const y = Math.round(7.5 - 7 * trace(x)) * 4 + 2;
    return `M${x} ${y}h.15`;
  }).join('');
}

function sine(x: number, period: number, phase = 0) {
  return Math.sin(x * 2 * Math.PI / period + phase);
}

function pulse(x: number, center: number, width: number) {
  return Math.exp(-0.5 * ((x - center) / width) ** 2);
}

function heartbeat(x: number) {
  const beat = x % 66;
  return 0.18 * pulse(beat, 8, 2.4) - 0.26 * pulse(beat, 16, 1.4)
    + 0.94 * pulse(beat, 19, 1.35) - 0.49 * pulse(beat, 22, 1.7)
    + 0.29 * pulse(beat, 32, 4);
}

const frames = ([
  [x => 0.66 * sine(x, 108, -0.6), x => 0.85 * sine(x, 72, 0.85)],
  [x => 0.52 * sine(x, 23, 1.1) * (0.62 + 0.38 * sine(x, 78)),
    x => 0.98 * sine(x, 17) * (0.63 + 0.37 * sine(x, 74, 0.45))],
  [x => 0.60 * heartbeat(x + 58) - 0.23, heartbeat],
  [x => 0.78 * pulse(x % 73, 31, 10) - 0.43,
    x => 1.18 * pulse(x % 73, 18, 5.2) - 0.27],
] satisfies [Trace, Trace][]).map(([secondary, primary]) => [dotTrace(secondary), dotTrace(primary)]);

export function TerminalWaveform({ animated }: { animated: boolean }) {
  return <div className="topbar-waveform" data-animated={animated} aria-hidden="true">
    {frames.map(([secondary, primary], index) => <div className="topbar-waveform-frame" key={index}>
      <svg viewBox={`0 0 ${columns} ${height}`} preserveAspectRatio="none" focusable="false">
        <path d={secondary} />
        <path d={primary} />
      </svg>
    </div>)}
  </div>;
}
