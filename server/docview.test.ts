import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { colIndex, colName, delimitedPage, docxPage, documentPage, fontStack, formatNumber, guessSep, hex6, libFile, metaLine, parseDelimited, pdfPage, pptxPage, safeLinks, withMods, xlsxPage } from './docview.ts';
import { parseXml, resolvePart, Zip } from './officezip.ts';

/** A zip of these parts (deflated), enough for the readers. */
function zip(parts: Record<string, string | Buffer>): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const raw = Buffer.isBuffer(text) ? text : Buffer.from(text);
    const data = zlib.deflateRawSync(raw);
    const n = Buffer.from(name);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(20, 4);
    l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc(raw), 14);
    l.writeUInt32LE(data.length, 18);
    l.writeUInt32LE(raw.length, 22);
    l.writeUInt16LE(n.length, 26);
    locals.push(l, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc(raw), 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

test('zip and xml: parts, entities, prefixes, relative targets', () => {
  const z = new Zip(zip({ 'a/b.xml': '<x:root a="1 &amp; 2"><x:t>Hi &lt;there&gt;</x:t><![CDATA[<raw>]]></x:root>' }));
  assert.deepEqual(z.names(), ['a/b.xml']);
  const t = parseXml(z.text('a/b.xml')!);
  const root = t.children[0]!;
  assert.equal(root.name, 'root');
  assert.equal(root.attrs.a, '1 & 2');
  assert.equal(root.children[0]!.text, 'Hi <there>');
  assert.equal(root.text, '<raw>');
  assert.equal(resolvePart('ppt/slides', '../media/a.png'), 'ppt/media/a.png');
  assert.equal(resolvePart('xl', '/xl/worksheets/sheet1.xml'), 'xl/worksheets/sheet1.xml');
  assert.throws(() => new Zip(Buffer.from('not a zip')), /not a zip/);
});

test('number formats: dates, times, decimals, thousands, percent, currency', () => {
  assert.equal(formatNumber(46023, 'yyyy-mm-dd'), '2026-01-01');
  assert.equal(formatNumber(46023.5, 'dd/mm/yyyy hh:mm'), '2026-01-01 12:00');
  assert.equal(formatNumber(0.25, 'h:mm'), '06:00');
  assert.equal(formatNumber(1234.567, '#,##0.00'), '1,234.57');
  assert.equal(formatNumber(-1234.5, '#,##0.00'), '-1,234.50');
  assert.equal(formatNumber(0.1234, '0.0%'), '12.3%');
  assert.equal(formatNumber(12.5, '#,##0.00 [$€-407]'), '12.50 €');
  assert.equal(formatNumber(12.5, '"$"#,##0.00'), '$12.50');
  assert.equal(formatNumber(-5, '#,##0;(#,##0)'), '(5)');
  // Leading zeros of the format stay (#2829): a zip code, an invoice number.
  assert.equal(formatNumber(2134, '00000'), '02134');
  assert.equal(formatNumber(7, '000'), '007');
  assert.equal(formatNumber(5.5, '000.0'), '005.5');
  assert.equal(formatNumber(-7, '0000'), '-0007');
  assert.equal(formatNumber(123456, '00000'), '123456', 'a longer number is not cut');
  assert.equal(formatNumber(0.5, '0.00'), '0.50', 'one 0 pads nothing');
  assert.equal(formatNumber(0.1 + 0.2, undefined), '0.3');
  assert.equal(formatNumber(1.5, '[h]:mm'), '36:00');
  // Elapsed times count on past a day, whatever the brackets' unit and whatever comes before it (a timesheet's total).
  assert.equal(formatNumber(1.5, '[hh]:mm'), '36:00');
  assert.equal(formatNumber(1.5, '[Red][h]:mm'), '36:00');
  assert.equal(formatNumber(1.5, '[mm]:ss'), '2160:00');
  // Rounded as Excel shows it: the number read to 15 significant digits, a half up (toFixed rounded the binary number,
  // and 1.005 is 1.00499999999999989… there). Optional decimals and the exponent's digits as the format says.
  assert.equal(formatNumber(1.005, '0.00'), '1.01');
  assert.equal(formatNumber(2.675, '#,##0.00'), '2.68');
  assert.equal(formatNumber(-2.675, '"$"#,##0.00'), '-$2.68');
  assert.equal(formatNumber(0.285, '0%'), '29%');
  assert.equal(formatNumber(1.25, '0.0#'), '1.25');
  assert.equal(formatNumber(1.5, '0.0#'), '1.5');
  assert.equal(formatNumber(12345, '0.00E+00'), '1.23E+04');
  assert.equal(formatNumber(0.000123, '0.00E+00'), '1.23E-04');
  assert.equal(formatNumber(9.995, '0.00E+00'), '1.00E+01');
  // Only #s after the point (#2829 follow-up): pad and group like fixed decimals; over 100 decimals no longer throws.
  assert.equal(formatNumber(5.5678, '000.##'), '005.57');
  assert.equal(formatNumber(1234.5, '#,##0.##'), '1,234.5');
  assert.doesNotThrow(() => formatNumber(1.5, `0.${'0'.repeat(120)}`));
});

test('Excel preview shows AM and PM for 12-hour clocks', () => {
  assert.equal(formatNumber(0, 'h:mm AM/PM'), '12:00 AM');
  assert.equal(formatNumber(0.25, 'h:mm AM/PM'), '6:00 AM');
  assert.equal(formatNumber(0.5, 'h:mm AM/PM'), '12:00 PM');
  assert.equal(formatNumber(0.75, 'h:mm AM/PM'), '6:00 PM');
  assert.equal(formatNumber((18 * 3600 + 5 * 60 + 9) / 86400, 'h:mm:ss AM/PM'), '6:05:09 PM');
  assert.equal(formatNumber(46023.75, 'yyyy-mm-dd hh:mm AM/PM'), '2026-01-01 06:00 PM');
  assert.equal(formatNumber(0.75, 'h AM/PM'), '6 PM');
  assert.equal(formatNumber(0.75, 'h:mm "AM/PM"'), '18:00');
  assert.equal(formatNumber(0.75, 'h:mm'), '18:00');
});

test('Excel preview: a clock without hours starts at the minutes (built-in mm:ss and mm:ss.0)', () => {
  const sec = (n: number) => n / 86400;
  assert.equal(formatNumber(sec(65), 'mm:ss'), '01:05');
  assert.equal(formatNumber(sec(65), 'm:ss'), '1:05');
  assert.equal(formatNumber(sec(3599), 'mm:ss'), '59:59');
  assert.equal(formatNumber(sec(65.25), 'mm:ss.0'), '01:05.3');
  assert.equal(formatNumber(sec(65.96), 'mm:ss.0'), '01:06.0', 'tenths round up into the next second');
  assert.equal(formatNumber(sec(83.456), 'mm:ss.00'), '01:23.46');
  assert.equal(formatNumber(sec(9), 'ss'), '09');
  assert.equal(formatNumber(sec(3725.5), 'hh:mm:ss.0'), '01:02:05.5');
  assert.equal(formatNumber(sec(3725), 'h:mm:ss'), '01:02:05', 'a clock with hours is as before');
});

test('number formats: a comma after the last digit shows thousands or millions (a report "in thousands")', () => {
  // Each comma that ends the digits divides by 1,000; one between digits stays the thousands separator.
  assert.equal(formatNumber(1234567, '#,##0,'), '1,235');
  assert.equal(formatNumber(1234567, '#,##0,"K"'), '1,235K');
  assert.equal(formatNumber(1234567, '0.0,,'), '1.2');
  assert.equal(formatNumber(-1234567, '#,##0.0,,;(#,##0.0,,)'), '(1.2)');
  assert.equal(formatNumber(987654321, '#,##0,,'), '988');
  assert.equal(formatNumber(1500, '0,'), '2');
  assert.equal(formatNumber(1234567, '#,##0'), '1,234,567', 'a comma between digits only separates');
  assert.equal(formatNumber(1234567, '#,##0.00'), '1,234,567.00');
});

test('number formats: text around the number stays (1.2K, 3 items, USD 1,234), signs are not written twice', () => {
  assert.equal(formatNumber(1234, '0.0,"K"'), '1.2K');
  assert.equal(formatNumber(1234567, '#,##0,,"M"'), '1M');
  assert.equal(formatNumber(3, '0 "items"'), '3 items');
  assert.equal(formatNumber(-5, '0" pcs"'), '-5 pcs');
  assert.equal(formatNumber(1234, '"USD "#,##0'), 'USD 1,234');
  assert.equal(formatNumber(1234, '"US$ "#,##0'), 'US$ 1,234');
  assert.equal(formatNumber(1234.5, '#,##0.00\\ "kg"'), '1,234.50 kg');
  assert.equal(formatNumber(5, '0\\h'), '5h');
  assert.equal(formatNumber(0.5, '0%" done"'), '50% done');
  assert.equal(formatNumber(1, '"Total: "0'), 'Total: 1');
  // What formatNumber writes itself stays once: the currency sign, a negative section's brackets and minus, %.
  assert.equal(formatNumber(1234.5, '#,##0.00\\ "€"'), '1,234.50 €');
  assert.equal(formatNumber(-1234.5, '"$"#,##0.00;\\("$"#,##0.00\\)'), '($1,234.50)');
  assert.equal(formatNumber(1234.5, '_("$"* #,##0.00_)'), '$1,234.50');
  assert.equal(formatNumber(-1234, '#,##0;[Red]\\-#,##0'), '-1,234');
  assert.equal(formatNumber(1234, '#,##0 ;(#,##0)'), '1,234');
  assert.equal(formatNumber(0.25, '0.0%'), '25.0%');
});

test('columns, CSV and links', () => {
  assert.equal(colName(0), 'A');
  assert.equal(colName(27), 'AB');
  assert.equal(colIndex('AB'), 27);
  assert.deepEqual(parseDelimited('a,"b,c"\n"x ""y""",z\r\n', ','), [['a', 'b,c'], ['x "y"', 'z']]);
  assert.equal(guessSep('name;city;amount\nA;B;1,5'), ';');
  assert.equal(guessSep('a\tb\tc'), '\t');
  assert.equal(safeLinks('<a href="javascript:alert(1)">x</a><a href="https://example.com">y</a>'), '<a>x</a><a href="https://example.com">y</a>');
  const page = delimitedPage('l.csv', 'n,v\n<b>,2\n', ',', '');
  assert.ok(page.includes('&lt;b&gt;'));
  assert.ok(!page.includes('<b>,'));
});

function populatedPreviewRows(page: string): string[][] {
  return Array.from(page.matchAll(/<tr>(.*?)<\/tr>/gs), ([, row]) =>
    Array.from(row!.matchAll(/<td\b[^>]*>([^<]+)<\/td>/g), ([, cell]) => cell!),
  ).filter((row) => row.length > 0);
}

test('the note over a cut table counts the columns of the file, not the empty ones of the grid', () => {
  const tall = Array.from({ length: 3500 }, (_, i) => `${i},b,c`).join('\n');
  assert.match(delimitedPage('t.csv', tall, ',', ''), /Showing the first 3000 rows and 3 columns of 3500 × 3\./);
  const wide = Array.from({ length: 250 }, (_, i) => `c${i}`).join(',');
  assert.match(delimitedPage('w.csv', wide, ',', ''), / and 200 columns of 1 × 250\./);
});

test('CSV and TSV previews read the UTF-16 byte order mark before splitting rows and columns', async () => {
  const csv = Buffer.from('\uFEFFCity;Note\r\nLondon;"£1,200, paid, shipped"\r\n', 'utf16le');
  const tsv = Buffer.from('\uFEFFCity\tNote\r\nLondon\t£1,200, paid, shipped\r\n', 'utf16le').swap16();
  const rows = [['City', 'Note'], ['London', '£1,200, paid, shipped']];
  assert.deepEqual(populatedPreviewRows(await documentPage('csv', 'cities.csv', csv, '')), rows);
  assert.deepEqual(populatedPreviewRows(await documentPage('tsv', 'cities.tsv', tsv, '')), rows);
});

test('CSV preview keeps decimal commas in semicolon-separated amounts', async () => {
  const csv = 'Price;Tax;Total\n10,00;1,10;11,10\n20,00;2,20;22,20\n30,00;3,30;33,30\n40,00;4,40;44,40\n';
  assert.equal(guessSep(csv), ';');
  const rows = populatedPreviewRows(await documentPage('csv', 'prices.csv', Buffer.from(csv), ''));
  assert.deepEqual(rows[0], ['Price', 'Tax', 'Total']);
  assert.deepEqual(rows[1], ['10,00', '1,10', '11,10']);
});

test('CSV preview ignores quoted separators when the sample ends inside a cell', async () => {
  const note = 'done, archived, invoiced, confirmed, filed';
  const csv = `id;notes\n42;"${'one, two, '.repeat(500)}"\n43;${note}`;
  const page = await documentPage('csv', 'notes.csv', Buffer.from(csv), '');
  const rows = populatedPreviewRows(page);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ['id', 'notes']);
  assert.deepEqual(rows[2], ['43', note]);
});

test('viewer libraries: only the files the viewer pages load', () => {
  assert.ok(libFile('pdfjs/build/pdf.min.mjs'));
  assert.ok(libFile('pdfjs/web/pdf_viewer.css'));
  assert.ok(libFile('docx/dist/docx-preview.min.js'));
  assert.ok(libFile('jszip/dist/jszip.min.js'));
  assert.equal(libFile('pdfjs/package.json'), null);
  assert.equal(libFile('pdfjs/build/../package.json'), null);
  assert.equal(libFile('pdfjs/build/pdf.mjs'), null);
  assert.equal(libFile('mammoth/lib/index.js'), null);
  assert.equal(libFile('build/pdf.min.mjs'), null);
});

test('colours with modifiers and theme fonts', () => {
  const mods = (xml: string) => parseXml(xml).children[0]!;
  assert.equal(withMods('#000000', mods('<c><tint val="75000"/></c>')), '#404040');
  assert.equal(withMods('#FFFFFF', mods('<c><lumMod val="50000"/></c>')), '#808080');
  assert.equal(withMods('#4472C4', mods('<c/>')), '#4472C4');
  assert.match(fontStack('Calibri Light'), /^'Calibri Light',Carlito,/);
  assert.ok(!fontStack('x"};body{color:red').includes('"};'));
});

test('xlsx: sheets as tabs, shared strings, styles, merges; hidden sheets left out', () => {
  const buf = zip({
    'xl/workbook.xml': `<workbook xmlns:r="${R}"><sheets><sheet name="Sales &amp; more" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" r:id="rId2" state="hidden"/><sheet name="Two" sheetId="3" r:id="rId3"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${R}/worksheet" Target="/xl/worksheets/sheet3.xml"/><Relationship Id="rId4" Type="${R}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId5" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><r><t>Ri</t></r><r><t>ch</t></r></si><si><t>&lt;script&gt;</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><fonts><font/><font><b/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/></patternFill></fill></fills><cellXfs><xf numFmtId="0"/><xf numFmtId="0" fontId="1" fillId="2"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><cols><col min="2" max="2" width="20" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="s" s="1"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="2"><v>46023</v></c><c r="B2" s="3"><v>0.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="s"><v>2</v></c><c r="E2" s="0"><f>SUM(B2:B2)&amp;"x"</f><v>1234.5</v></c></row></sheetData><mergeCells><mergeCell ref="A3:B3"/></mergeCells></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet3.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>second</t></is></c></row></sheetData></worksheet>',
  });
  const html = xlsxPage('s.xlsx', buf, '');
  assert.ok(html.includes('>Sales &amp; more</label>'));
  assert.ok(html.includes('>Two</label>'));
  assert.ok(!html.includes('Secret') && !html.includes('hidden<'));
  assert.ok(html.includes('font-weight:600;background:#DDEBF7'));
  assert.ok(html.includes('>Rich<'));
  assert.ok(html.includes('>2026-01-01<'));
  assert.ok(html.includes('>50.0%<'));
  assert.ok(html.includes('>TRUE<'));
  assert.ok(html.includes('&lt;script&gt;') && html.split('<script>').length === 2, 'only the page\'s own script');
  assert.ok(html.includes('colspan="2"'));
  // Formula bar: the formula on its cell; numbers (not dates) follow the viewer's decimal comma.
  assert.ok(html.includes('data-f="SUM(B2:B2)&amp;&quot;x&quot;"'));
  assert.ok(/class="n loc"[^>]*>1234\.5</.test(html));
  assert.ok(!/class="[^"]*loc[^"]*"[^>]*>2026-01-01</.test(html));
  assert.ok(html.includes('class="fx"'));
  assert.ok(html.indexOf('class="panes"') < html.indexOf('class="tabs"'), 'sheet tabs at the bottom');
  assert.ok(html.includes('width:145px'));
  assert.ok(html.includes('>second<'));
});

test('xlsx: hidden rows and columns are left out, as Excel shows the sheet', () => {
  const cell = (r: string, v: string) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const buf = zip({
    'xl/workbook.xml': `<workbook xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    // B hidden (with a width), D hidden without one; row 2 hidden; A4:C4 merged across the hidden B; D6:E6 starts in
    // the hidden D, so it is no merge.
    'xl/worksheets/sheet1.xml': `<worksheet><cols><col min="2" max="2" width="12" hidden="1" customWidth="1"/><col min="4" max="4" hidden="true"/></cols><sheetData><row r="1">${cell('A1', 'a1')}${cell('B1', 'secret col')}${cell('C1', 'c1')}${cell('D1', 'secret too')}${cell('E1', 'e1')}</row><row r="2" hidden="1">${cell('A2', 'secret row')}</row><row r="3">${cell('A3', 'a3')}${cell('C3', 'c3')}</row><row r="4">${cell('A4', 'wide')}</row><row r="6">${cell('D6', 'gone')}${cell('E6', '')}${cell('F6', 'f6')}</row></sheetData><mergeCells><mergeCell ref="A4:C4"/><mergeCell ref="D6:E6"/></mergeCells></worksheet>`,
  });
  const html = xlsxPage('s.xlsx', buf, '');
  assert.ok(!html.includes('secret'), 'no hidden cell');
  assert.ok(!html.includes('gone'));
  const heads = [...html.matchAll(/<thead>.*?<\/thead>/gs)][0]![0];
  assert.ok(heads.includes('<th>A</th><th>C</th><th>E</th><th>F</th>'), 'the letters skip B and D');
  assert.ok(/<tr><th>1<\/th>[^]*?<tr><th>3<\/th>/.test(html) && !html.includes('<tr><th>2</th>'), 'the numbers skip row 2');
  // Columns after a hidden one name their place (data-c), so the formula bar shows C3, not B3.
  assert.ok(html.includes('<tr><th>3</th><td>a3</td><td data-c="2">c3</td>'));
  assert.ok(html.includes('colspan="2"') && !html.includes('colspan="3"'), 'A4:C4 spans the two shown columns');
  assert.ok(html.includes('<td data-c="4"></td><td data-c="5">f6</td>'), 'D6:E6 starts hidden: E6 is a cell of its own');
});

test('pptx: slides in order, placeholders placed by the layout, text sizes, pictures, theme colours', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const buf = zip({
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="${R}"><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="${R}/slide" Target="slides/slide2.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="${R}"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>First &amp; title</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr><a:xfrm><a:off x="6096000" y="0"/><a:ext cx="1219200" cy="685800"/></a:xfrm></p:spPr></p:pic><p:sp><p:spPr><a:xfrm><a:off x="0" y="3429000"/><a:ext cx="6096000" cy="1000000"/></a:xfrm><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2400" b="1"/><a:t>&lt;b&gt;bold&lt;/b&gt;</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId9" Type="${R}/image" Target="../media/image1.png"/></Relationships>`,
    'ppt/slides/slide2.xml': '<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Shown first</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    'ppt/slideLayouts/slideLayout1.xml': '<p:sldLayout xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1219200" y="685800"/><a:ext cx="6096000" cy="1371600"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld></p:sldLayout>',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': '<p:sldMaster xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree/></p:cSld><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle></p:txStyles></p:sldMaster>',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    'ppt/theme/theme1.xml': '<a:theme xmlns:a="a"><a:themeElements><a:clrScheme><a:dk1><a:sysClr lastClr="000000"/></a:dk1><a:lt1><a:sysClr lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
    'ppt/media/image1.png': png,
  });
  const html = pptxPage('d.pptx', buf, '');
  assert.ok(html.indexOf('Shown first') < html.indexOf('First &amp; title'), 'the order of sldIdLst');
  assert.ok(html.includes('left:10%;top:10%;width:50%;height:20%'), 'the title takes the layout’s place');
  assert.match(html, /text-align:center">First/, 'the master’s title alignment');
  assert.ok(html.includes('font-size:4.583333333333333cqw'), '44 pt on a 13.33 in slide');
  assert.ok(html.includes('background:#4472C4'), 'theme colour');
  assert.ok(html.includes('&lt;b&gt;bold&lt;/b&gt;') && !html.includes('<b>bold'));
  assert.ok(html.includes(`url(data:image/png;base64,${png.toString('base64')})`) && html.includes('class="pic im0"'));
  assert.ok(html.includes('<div class="num">1 / 2</div></div>') && html.includes('2 / 2'), 'the number on each slide');
  assert.ok(html.includes('id="zoom"') && html.includes('1280*s'), 'zoom: 100 % is the slide at 96 dpi');
});

test('docx: a viewer page that lays the document out in the page, from the libraries under the token', () => {
  const html = docxPage('r<x>.docx', '/preview/T/_taskdesk/', '');
  assert.ok(html.includes('src="/preview/T/_taskdesk/docx/dist/docx-preview.min.js"'));
  assert.ok(html.includes('src="/preview/T/_taskdesk/jszip/dist/jszip.min.js"'));
  assert.ok(html.includes('r&lt;x&gt;.docx') && !html.includes('r<x>.docx'));
  assert.ok(html.includes('id="zoom"') && html.includes('wireZoom('));
});

test('the bar names the kind and size of the file', async () => {
  assert.equal(metaLine('a.pdf', 3277), 'PDF · 3.2 KB');
  assert.equal(metaLine('b.xlsx', 900), 'XLSX · 900 B');
  assert.equal(metaLine('c.pptx', 5 * 1024 * 1024), 'PPTX · 5.0 MB');
  assert.ok(pdfPage('a.pdf', '/L/', '', 3277).includes('<span class="meta" id="meta"> · PDF · 3.2 KB</span>'));
  assert.ok((await documentPage('csv', 'l.csv', Buffer.from('a,b\n1,2\n'), '')).includes(' · CSV · 8 B</span>'));
  assert.ok(!(await documentPage('legacy', "x.$'", Buffer.from(''), '')).includes('<script'), 'replace patterns in a name do nothing');
});

test('a broken or legacy file gets a page that says so', async () => {
  assert.match(await documentPage('xlsx', 'x.xlsx', Buffer.from('nope'), ''), /could not be read: not a zip file/);
  assert.match(await documentPage('legacy', 'old.doc', Buffer.from(''), ''), /can't be previewed here\. Saved as \.docx/);
});

test('a crafted file cannot break out of the markup or hang the service', () => {
  // Colours and fonts from the file reach CSS only as hex digits and plain names.
  assert.equal(hex6('#"><img src=x onerror=alert(1)>'), undefined);
  assert.equal(withMods('#"><img src=x>', parseXml('<a/>').children[0]!), '');
  const font = fontStack('x" onfocus=alert(1) autofocus tabindex=1 x');
  assert.ok(!/["<>=]/.test(font), font);
  const bad = '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;';
  const xlsx = zip({
    'xl/workbook.xml': `<workbook xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${R}/theme" Target="theme/theme1.xml"/></Relationships>`,
    'xl/theme/theme1.xml': `<a:theme xmlns:a="a"><a:themeElements><a:clrScheme><a:lt1><a:srgbClr val="${bad}"/></a:lt1></a:clrScheme></a:themeElements></a:theme>`,
    'xl/styles.xml': '<styleSheet><fonts><font/><font><color theme="0"/></font></fonts><fills><fill/></fills><cellXfs><xf/><xf fontId="1"/></cellXfs></styleSheet>',
    // A merge over every column of a huge range, and a column range from far below zero: both must stay cheap.
    'xl/worksheets/sheet1.xml': '<worksheet><cols><col min="-1000000000000" max="1" width="9" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr" s="1"><is><t>hi</t></is></c></row></sheetData><mergeCells><mergeCell ref="A1:XFD1048576"/><mergeCell ref="B2:ZZZZZZZZ3"/>' + '<mergeCell ref="A5:GR3000"/>'.repeat(300) + '</mergeCells></worksheet>',
  });
  const t0 = Date.now();
  const html = xlsxPage('x.xlsx', xlsx, '');
  assert.ok(Date.now() - t0 < 3000, 'fast');
  assert.ok(!html.includes('<img') && !html.includes('onerror=alert(1)>'));
  const pptx = zip({
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="${R}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm><a:solidFill><a:srgbClr val="${bad}"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:rPr><a:solidFill><a:srgbClr val="${bad}"/></a:solidFill><a:latin typeface="${bad}"/></a:rPr><a:t>t</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tr><a:tc gridSpan="${bad}"><a:txBody><a:p/></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
  });
  const deck = pptxPage('d.pptx', pptx, '');
  assert.ok(!deck.includes('<img') && !deck.includes('onerror=alert(1)>'), 'no markup from the file');
});

test('an xlsx of a few hundred bytes cannot keep the service busy', () => {
  // The workbook part an unclosed "<?" over and over (499 bytes zipped): 45 s of the service before.
  let t0 = Date.now();
  xlsxPage('x.xlsx', zip({ 'xl/workbook.xml': '<?'.repeat(75_000) }), '');
  assert.ok(Date.now() - t0 < 3000, `workbook took ${Date.now() - t0} ms`);
  // A number format no spreadsheet app writes, on every cell: it is read per cell (20,000 "[" on 50 cells: 31 s before).
  const book = (fmt: string, cells: number) =>
    zip({
      'xl/workbook.xml': `<workbook xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
      'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${fmt.replace(/"/g, '&quot;')}"/><numFmt numFmtId="201" formatCode="#,##0.00"/></numFmts><cellXfs><xf/><xf numFmtId="200"/><xf numFmtId="201"/></cellXfs></styleSheet>`,
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1" s="2"><v>1234.5</v></c></row>${Array.from({ length: cells }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" s="1"><v>1234.5</v></c></row>`).join('')}</sheetData></worksheet>`,
    });
  t0 = Date.now();
  xlsxPage('x.xlsx', book('['.repeat(20_000), 50), '');
  assert.ok(Date.now() - t0 < 3000, `cells took ${Date.now() - t0} ms`);
  // Excel keeps a format to 255 characters: up to that it applies, a longer one leaves the cell General.
  const fits = xlsxPage('x.xlsx', book('0.00' + '"x"'.repeat(80), 1), '');
  const long = xlsxPage('x.xlsx', book('0.00' + '"x"'.repeat(100), 1), '');
  assert.equal(fits.match(/>1234\.50x{80}<\/td>/g)?.length, 1);
  assert.equal(long.match(/>1234\.5<\/td>/g)?.length, 1);
  assert.equal((fits + long).match(/>1,234\.50<\/td>/g)?.length, 2, 'a real format on the same sheet still applies');
});

test('a picture on every slide goes into the page once', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const slide = '<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree/></p:cSld></p:sld>';
  const rels = `<Relationships><Relationship Id="rId1" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`;
  const buf = zip({
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="${R}"><p:sldIdLst><p:sldId id="1" r:id="rId1"/><p:sldId id="2" r:id="rId2"/><p:sldId id="3" r:id="rId3"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships>${[1, 2, 3].map((i) => `<Relationship Id="rId${i}" Type="${R}/slide" Target="slides/slide${i}.xml"/>`).join('')}</Relationships>`,
    'ppt/slides/slide1.xml': slide, 'ppt/slides/slide2.xml': slide, 'ppt/slides/slide3.xml': slide,
    'ppt/slides/_rels/slide1.xml.rels': rels, 'ppt/slides/_rels/slide2.xml.rels': rels, 'ppt/slides/_rels/slide3.xml.rels': rels,
    'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout xmlns:p="p" xmlns:a="a" xmlns:r="${R}"><p:cSld><p:spTree><p:pic><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `<Relationships><Relationship Id="rId9" Type="${R}/image" Target="../media/logo.png"/></Relationships>`,
    'ppt/media/logo.png': png,
  });
  const html = pptxPage('d.pptx', buf, '');
  assert.equal(html.split(png.toString('base64')).length, 2, 'the data once');
  assert.equal(html.split('class="pic im0"').length, 4, 'shown on all three slides');
});

test('docx: embedded HTML (altChunk) is not rendered', () => {
  assert.ok(docxPage('a.docx', '/L/', '').includes('renderAltChunks:false'));
});

test('pptx: a chart frame is drawn from its chart part as an SVG', () => {
  const C = 'xmlns:c="c" xmlns:a="a"';
  const buf = zip({
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="${R}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="${R}" xmlns:c="c"><p:cSld><p:spTree><p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="6096000" cy="3429000"/></p:xfrm><a:graphic><a:graphicData><c:chart r:id="rId5"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': `<Relationships><Relationship Id="rId5" Type="${R}/chart" Target="../charts/chart1.xml"/></Relationships>`,
    'ppt/charts/chart1.xml': `<c:chartSpace ${C}><c:chart><c:plotArea><c:lineChart><c:ser><c:val><c:numRef><c:numCache><c:ptCount val="3"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>3</c:v></c:pt><c:pt idx="2"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>`,
  });
  const html = pptxPage('d.pptx', buf, '');
  assert.ok(html.includes('class="sh chart" style="left:0%;top:0%;width:50%;height:50%"'));
  assert.ok(html.includes('<svg class="chart"') && html.includes('<path d="M'), 'the line of the series');
});
