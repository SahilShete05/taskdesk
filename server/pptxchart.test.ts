import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseXml } from './officezip.ts';
import { chartSvg, niceTicks, readChart, shortNum } from './pptxchart.ts';

const C = 'xmlns:c="c" xmlns:a="a"';
const ser = (name: string, vals: number[], extra = '') =>
  `<c:ser><c:tx><c:strRef><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:strRef></c:tx>${extra}<c:cat><c:strRef><c:strCache><c:ptCount val="${vals.length}"/>${vals.map((_, i) => `<c:pt idx="${i}"><c:v>Q${i + 1}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val></c:ser>`;
const noColor = () => undefined;

test('readChart: series names, categories, values, kinds, colours and the legend', () => {
  const tree = parseXml(`<c:chartSpace ${C}><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:barChart><c:barDir val="col"/><c:grouping val="stacked"/>${ser('A', [1, 2, 3], '<c:spPr><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></c:spPr>')}${ser('B', [4, 5, 6])}</c:barChart><c:lineChart>${ser('L', [7, 8, 9])}</c:lineChart></c:plotArea><c:legend><c:legendPos val="b"/></c:legend></c:chart></c:chartSpace>`);
  const chart = readChart(tree, (n) => (n?.name === 'spPr' && n.children.length ? '#FF0000' : undefined))!;
  assert.equal(chart.title, undefined, 'autoTitleDeleted');
  assert.equal(chart.legend, 'b');
  assert.deepEqual(chart.groups.map((g) => [g.kind, g.grouping, g.series.length]), [['bar', 'stacked', 2], ['line', 'standard', 1]]);
  assert.deepEqual(chart.groups[0]!.series[0]!.cats, ['Q1', 'Q2', 'Q3']);
  assert.deepEqual(chart.groups[0]!.series[1]!.vals, [4, 5, 6]);
  assert.equal(chart.groups[0]!.series[0]!.color, '#FF0000');
  assert.equal(readChart(parseXml(`<c:chartSpace ${C}><c:chart><c:plotArea/></c:chart></c:chartSpace>`), noColor), undefined);
});

test('chartSvg: columns, a pie, and the file’s text only escaped', () => {
  const tree = parseXml(`<c:chartSpace ${C}><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>&lt;script&gt;x</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:barDir val="col"/>${ser('A', [1, 2, 3])}</c:barChart></c:plotArea></c:chart></c:chartSpace>`);
  const svg = chartSvg(readChart(tree, noColor)!, 16, 9, ['#112233']);
  assert.ok(svg.startsWith('<svg class="chart"') && svg.includes('viewBox="0 0 1000 563"'));
  assert.equal((svg.match(/<rect /g) ?? []).length, 3, 'one bar per value');
  assert.ok(svg.includes('fill="#112233"'), 'the theme’s first accent');
  assert.ok(svg.includes('&lt;script&gt;x') && !svg.includes('<script'));
  const pie = parseXml(`<c:chartSpace ${C}><c:chart><c:plotArea><c:pieChart>${ser('P', [50, 25, 25])}</c:pieChart></c:plotArea><c:legend><c:legendPos val="r"/></c:legend></c:chart></c:chartSpace>`);
  const p = chartSvg(readChart(pie, noColor)!, 4, 3, ['#111111', '#222222', '#333333']);
  assert.equal((p.match(/<path /g) ?? []).length, 3, 'one slice per point');
  assert.ok(p.includes('>Q1<') && p.includes('fill="#333333"'), 'legend of the points, a colour each');
});

test('chartSvg: a doughnut with one value is a ring, not a filled disc', () => {
  for (const vals of [[5], [5, 0]]) {
    const svg = chartSvg({ groups: [{ kind: 'doughnut', horizontal: false, grouping: 'standard', hole: 50, series: [{ name: 'D', cats: vals.map((_, i) => `Q${i + 1}`), vals, points: new Map() }] }] }, 4, 3, ['#111111']);
    const ring = svg.match(/<circle [^>]*stroke="#111111"[^>]*>/)?.[0];
    assert.ok(ring && /fill="none"/.test(ring) && /stroke-width="[\d.]+"/.test(ring), vals.join());
    assert.ok(!/<circle [^>]*fill="#111111"/.test(svg), 'no filled disc');
  }
  const pie = chartSvg({ groups: [{ kind: 'pie', horizontal: false, grouping: 'standard', series: [{ name: 'P', cats: ['Q1'], vals: [5], points: new Map() }] }] }, 4, 3, ['#111111']);
  assert.ok(/<circle [^>]*fill="#111111"/.test(pie), 'a pie with one value stays a disc');
});

test('niceTicks and shortNum', () => {
  assert.deepEqual(niceTicks(0, 182), [0, 50, 100, 150, 200]);
  assert.deepEqual(niceTicks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.equal(shortNum(2600), '2,600');
  assert.equal(shortNum(25000), '25k');
  assert.equal(shortNum(3.2e6), '3.2M');
  assert.equal(shortNum(40, true), '40%');
});
