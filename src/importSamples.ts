import { readSampleCsv, sampleTableFromRows } from './analysis';
import type { SampleTable } from './analysis';

export async function importSamples(file: File): Promise<SampleTable[]> {
  if (!/\.xlsx?$/i.test(file.name)) {
    const table = readSampleCsv(file.name, await file.text());
    return table ? [table] : [];
  }
  const { read, utils } = await import('xlsx');
  const workbook = read(await file.arrayBuffer(), { cellDates: true, cellFormula: false, cellHTML: false, sheetRows: 50_000 });
  return workbook.SheetNames.flatMap((sheet) => {
    const cells = utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet], { header: 1, raw: true, blankrows: false, defval: null });
    const name = workbook.SheetNames.length === 1 ? file.name : file.name + ' · ' + sheet;
    const table = sampleTableFromRows(name, cells);
    return table ? [table] : [];
  });
}
