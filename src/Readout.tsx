import { memo, useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { displayFor, readoutPalette, useAppearance } from './appearance';
import { workbenchReadoutPalette } from './workbenchAppearance';
import type { Display, Instrument } from './appearance';
import { unitGlyphs } from './readoutUnitGlyphs';

type Ink = Pick<ReturnType<typeof readoutPalette>, 'digits' | 'glow' | 'inactive'>;
type DigitalDisplay = Exclude<Display, 'oled'>;

// Sixteen segments with split horizontal bars and eight spokes through the center.
const vfdSegments = {
  a: [5, 3, 21, 3], b: [23, 3, 39, 3],
  c: [40, 4.8, 40, 31.2], d: [40, 33.8, 40, 60.2],
  e: [23, 62, 39, 62], f: [5, 62, 21, 62],
  g: [4, 33.8, 4, 60.2], h: [4, 4.8, 4, 31.2],
  i: [5, 32.5, 21, 32.5], j: [23, 32.5, 39, 32.5],
  k: [8, 7, 19.8, 29.5], l: [22, 6.5, 22, 29.5], m: [36, 7, 24.2, 29.5],
  n: [19.8, 35.5, 8, 58], o: [22, 35.5, 22, 58.5], p: [24.2, 35.5, 36, 58],
} as const;
const vfdGlyphs: Record<string, string> = {
  '0': 'abcdefgh', '1': 'cd', '2': 'abcefgij', '3': 'abcdefij',
  '4': 'cdhij', '5': 'abdefhij', '6': 'abdefghij', '7': 'abcd',
  '8': 'abcdefghij', '9': 'abcdefhij', '-': 'ij', '+': 'ijlo', 'E': 'abefghij',
};

function segmentPath(x1: number, y1: number, x2: number, y2: number, thickness: number) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const dx = (x2 - x1) / length;
  const dy = (y2 - y1) / length;
  const half = thickness / 2;
  const path = new Path2D();
  path.moveTo(x1, y1);
  path.lineTo(x1 + dx * half - dy * half, y1 + dy * half + dx * half);
  path.lineTo(x2 - dx * half - dy * half, y2 - dy * half + dx * half);
  path.lineTo(x2, y2);
  path.lineTo(x2 - dx * half + dy * half, y2 - dy * half - dx * half);
  path.lineTo(x1 + dx * half + dy * half, y1 + dy * half - dx * half);
  path.closePath();
  return path;
}

const vfdPaths = Object.entries(vfdSegments).map(([id, [x1, y1, x2, y2]], index) => ({
  id, path: segmentPath(x1, y1, x2, y2, index < 10 ? 3.2 : 2.2),
}));
const vfdUnitPaths = new Map(Object.entries(unitGlyphs).map(([character, { segments }]) => {
  const path = new Path2D();
  for (const stroke of segments) {
    for (let index = 2; index < stroke.length; index += 2) {
      path.addPath(segmentPath(
        5 + stroke[index - 2] * 6.4, 4 + stroke[index - 1] * 8,
        5 + stroke[index] * 6.4, 4 + stroke[index + 1] * 8, 4.1,
      ));
    }
  }
  return [character, path];
}));

// Bent cathode outlines, with a slight asymmetry at the turns and ends.
const nixieGlyphs = {
  '0': 'M23 6 C12 5 7 16 6.5 31 C6 47 11 58 21 59 C32 60 37 49 37.5 34 C38 18 33 7 23 6 Z',
  '1': 'M14 15 L23 7 Q24 6 24 9 V58',
  '2': 'M7 17 C8 10 14 6 22 6 C32 6 37 12 37 20 C37 33 20 37 8 53 L7 58 H38',
  '3': 'M8 12 Q13 6 22 6 C32 6 36 12 36 20 C36 27 30 31 21 31 H17 M22 31 C32 31 38 37 38 46 C38 54 31 59 22 59 Q12 59 6 52',
  '4': 'M25 7 L6 40 Q5 42 8 42 H39 M30 16 V58',
  '5': 'M36 7 H11 L8 30 C12 27 16 26 21 26 C32 26 38 32 38 43 C38 53 31 59 21 59 C14 59 9 56 6 52',
  '6': 'M34 10 C29 6 24 5 18 8 C10 12 6 23 6 38 C6 51 12 59 23 59 C32 59 38 52 38 43 C38 33 31 27 22 27 C15 27 9 32 6 39',
  '7': 'M6 7 H36 Q38 7 37 9 C25 23 20 39 17 58',
  '8': 'M23 30.5 C14 30 9 25 9 18 C9 11 15 6 23 6 C31 6 36 11 36 18 C36 25 31 30 23 30.5 C13 31 6 37 6 46 C6 54 13 59 22 59 C31 59 38 54 38 46 C38 37 31 31 23 30.5 Z',
  '9': 'M38 26 C35 33 29 38 21 38 C12 38 6 32 6 23 C6 13 12 6 22 6 C33 6 38 14 38 27 C38 44 33 54 25 58 C19 61 13 59 9 55',
  '-': 'M10 32.5 H34',
  '+': 'M10 32.5 H34 M22 20.5 V44.5',
  'E': 'M36 7 H10 V58 H36 M10 32 H32',
  '.': 'M5 58 h.01',
};
const nixiePaths = new Map(Object.entries(nixieGlyphs).map(([glyph, path]) => [glyph, new Path2D(path)]));
const nixieUnitPaths = new Map(Object.entries(unitGlyphs).map(([glyph, { filament }]) => [glyph, new Path2D(filament)]));
const matrixUnitGlyphs = new Map(Object.entries(unitGlyphs).map(([glyph, { matrix }]) => [glyph, matrix.split(' ')]));
const led: Record<string, string[]> = {
  '0': ['01110', '11011', '10001', '10001', '10001', '11011', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '01110', '00000', '00000', '00000'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
};

function paintMatrix(context: CanvasRenderingContext2D, value: string, palette: Ink, unit: boolean) {
  const glyph = unit ? matrixUnitGlyphs.get(value) : led[value];
  for (let row = 0; row < 7; row++) {
    for (let column = 0; column < 5; column++) {
      const active = glyph?.[row][column] === '1';
      context.fillStyle = active ? palette.digits : palette.inactive;
      context.shadowColor = active ? palette.glow : 'transparent';
      context.shadowBlur = active ? 3.5 : 0;
      context.fillRect(2 + column * 8, 2 + row * 9, 6, 6);
    }
  }
}

function paintVfd(context: CanvasRenderingContext2D, value: string, palette: Ink, unit: boolean) {
  // Shear around the glyph's center to retain even spacing.
  context.transform(1, 0, -0.22, 1, 7.15, 0);
  if (!unit) {
    const enabled = vfdGlyphs[value] ?? '';
    context.fillStyle = palette.inactive;
    for (const { id, path } of vfdPaths) {
      if (!enabled.includes(id)) context.fill(path);
    }
  }
  context.fillStyle = palette.digits;
  context.shadowColor = palette.glow;
  context.shadowBlur = 4.5;
  if (unit) {
    const path = vfdUnitPaths.get(value);
    if (path) context.fill(path);
    return;
  }
  const enabled = vfdGlyphs[value] ?? '';
  for (const { id, path } of vfdPaths) {
    if (enabled.includes(id)) context.fill(path);
  }
}

function paintNixie(context: CanvasRenderingContext2D, value: string, palette: Ink, unit: boolean) {
  const path = (unit ? nixieUnitPaths : nixiePaths).get(value);
  if (!path) return;
  const point = value === '.';
  context.lineCap = 'round';
  context.lineJoin = 'round';

  context.save();
  context.translate(0.65, 0.9);
  context.strokeStyle = palette.inactive;
  context.lineWidth = point ? 4.9 : 5.1;
  context.stroke(path);
  context.restore();

  context.strokeStyle = palette.glow;
  context.shadowColor = palette.glow;
  context.globalAlpha = 0.46;
  context.shadowBlur = 20;
  context.lineWidth = point ? 6 : 6.8;
  context.stroke(path);

  context.globalAlpha = 0.85;
  context.shadowBlur = 7;
  context.lineWidth = point ? 4.4 : 4.8;
  context.stroke(path);

  const emissionTint = (strength: number) => 'color-mix(in srgb, ' + palette.digits + ' ' + strength + '%, ' + palette.glow + ')';
  const emission = context.createLinearGradient(6, 10, 38, 58);
  emission.addColorStop(0, emissionTint(98));
  emission.addColorStop(0.23, emissionTint(78));
  emission.addColorStop(0.48, emissionTint(96));
  emission.addColorStop(0.75, emissionTint(82));
  emission.addColorStop(1, emissionTint(96));

  context.shadowBlur = 0;
  context.globalAlpha = 1;
  context.strokeStyle = emission;
  context.lineWidth = point ? 3.8 : 3.1;
  context.stroke(path);
}

const digitBleed = 12;

function digitAdvance(digit: string, display: DigitalDisplay) {
  return digit === '.' ? 17 : display === 'nixie' ? 44 : 47;
}

function digitalWidth(value: string, display: DigitalDisplay) {
  return [...value].reduce((sum, digit) => sum + digitAdvance(digit, display), display === 'vfd' ? 6 : 0);
}

function DigitalValue({ value, display, palette: { digits, glow, inactive }, unit = false }: {
  value: string; display: DigitalDisplay; palette: Ink; unit?: boolean;
}) {
  const surface = useRef<HTMLCanvasElement>(null);
  // A digit has room for the slanted segments and glow to extend outside its layout cell.
  const horizontalPadding = unit ? (display === 'vfd' ? 6 : 3) : digitBleed + (display === 'vfd' ? 0 : 3);
  const width = unit ? digitalWidth(value, display) : digitAdvance(value, display) + 2 * digitBleed;
  const density = display === 'matrix' ? 1 : 2;

  useLayoutEffect(() => {
    const context = surface.current?.getContext('2d');
    if (!context) return;
    const palette = { digits, glow, inactive };
    context.setTransform(density, 0, 0, density, 0, 0);
    context.clearRect(0, 0, width, 72);
    let x = horizontalPadding;
    for (const digit of value) {
      context.save();
      context.translate(x, 3);
      if (display === 'nixie') {
        paintNixie(context, digit, palette, unit);
      } else if (digit === '.') {
        context.fillStyle = palette.digits;
        context.shadowColor = palette.glow;
        context.shadowBlur = 4;
        if (display === 'vfd') context.fillRect(3, 59, 4.6, 4.6);
        else context.fillRect(1, 57, 8, 7);
      } else if (display === 'vfd') {
        paintVfd(context, digit, palette, unit);
      } else {
        paintMatrix(context, digit, palette, unit);
      }
      context.restore();
      x += digitAdvance(digit, display);
    }
  }, [density, display, horizontalPadding, value, width, digits, glow, inactive, unit]);

  const style = {
    '--digit-width': width / 75 + 'em',
    insetInlineStart: unit ? undefined : -digitBleed / 75 + 'em',
  } as CSSProperties;
  return <canvas width={width * density} height={72 * density} className="digital-value" style={style} aria-hidden="true" ref={surface} />;
}

function readoutPlaces(value: string) {
  const characters = [...value];
  const decimal = characters.indexOf('.');
  const anchor = decimal < 0 ? characters.length : decimal;
  return characters.map((character, index) => ({ place: index - anchor, character }));
}

export const Readout = memo(function Readout({ value, unit, instrument, display: preview, decorative = false, workbench = false }: {
  value: string; unit?: string; instrument: Instrument; display?: Display; decorative?: boolean; workbench?: boolean;
}) {
  const appearance = useAppearance();
  const display = preview ?? (workbench ? appearance.workbench?.number?.display : undefined) ?? displayFor(appearance, instrument);
  const valueElement = useRef<HTMLSpanElement>(null);
  const previous = useRef({ value, unit, display });
  const places = readoutPlaces(value);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { value, unit, display };
    if (before.value === value || before.unit !== unit || before.display !== display || decorative ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const previousDigits = new Map(readoutPlaces(before.value).map(({ place, character }) => [place, character]));
    const motions: Animation[] = [];
    for (const digit of valueElement.current?.querySelectorAll<HTMLElement>('[data-digit]') ?? []) {
      if (previousDigits.get(Number(digit.dataset.place)) === digit.dataset.digit) continue;
      motions.push(digit.animate([
        { opacity: 0.72, transform: 'translateY(2px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ], { duration: 160, easing: 'ease-out' }));
    }
    return () => motions.forEach((motion) => motion.cancel());
  }, [value, unit, decorative, display]);
  const palette = workbench ? workbenchReadoutPalette(appearance, instrument, display) : readoutPalette(appearance, instrument, display);
  const digitalUnit = unit && display !== 'oled' && [...unit].every((character) => Object.hasOwn(unitGlyphs, character));
  const valueAdvance = display === 'oled' ? value.length * 0.6 : digitalWidth(value, display) / 75;
  const unitAdvance = digitalUnit ? digitalWidth(unit, display) / 75 : (unit?.length ?? 0) * 0.6;
  const colors = {
    '--readout-ink': palette.digits, '--readout-background': palette.background,
    '--readout-border': palette.border, '--readout-unit': palette.unit,
    '--readout-advance': Math.max(1, valueAdvance + unitAdvance),
    '--readout-gap': unit ? 0.18 : 0,
  } as CSSProperties;
  return (
    <span className={'readout readout-' + display} style={colors} aria-hidden={decorative || undefined}
      role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : value + (unit ? ' ' + unit : '')}>
      <span className="readout-content" aria-hidden="true">
        <span className={'readout-value' + (display === 'oled' ? ' oled-value' : '')} ref={valueElement}>
          {places.map(({ place, character }) => <span key={place} data-place={place}
            data-digit={/^[0-9]$/.test(character) ? character : undefined}
            className={display === 'oled' ? undefined : 'readout-digit-digital'}
            style={display === 'oled' ? undefined : { width: digitAdvance(character, display) / 75 + 'em' }}>
            {display === 'oled' ? character : <DigitalValue value={character} display={display} palette={palette} />}
          </span>)}
        </span>
        {unit && <span className={'readout-unit' + (display === 'oled' ? ' oled-value' : '')}>
          {digitalUnit
            ? <DigitalValue value={unit} display={display} palette={{ ...palette, digits: palette.unit }} unit />
            : unit}
        </span>}
      </span>
    </span>
  );
});
