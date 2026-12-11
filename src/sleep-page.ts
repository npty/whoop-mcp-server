import type { WhoopClient, WhoopSleep } from '@yuridivonis/whoop-client';
import { localDate, localTime, wakeDay } from './days.js';
import { MISSING, dayOf, formatDuration, mean, num, readable, scoreStateLabel, sleepView } from './render.js';

/**
 * The sleep section of the home page: the same fields get_sleep_analysis returns, drawn
 * as rings, a stacked chart and tables. Built on the server, with no script, so the page's
 * policy still allows nothing but the Copy button's.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const SLEEP_DAYS = 14;
// Same lead as the tools: a sleep's cycle can start days before it is scored.
const CYCLE_LEAD_DAYS = 3;

export type Night = ReturnType<typeof sleepView> & {
	key: string;
	date: string;
	bed: string;
	wake: string;
	state: string;
	/** Asleep time from naps on this night's day, already counted in the totals below; null when none. */
	napAsleep: number | null;
};

export type Nap = ReturnType<typeof sleepView> & { key: string; date: string; start: string; end: string; state: string };

export interface SleepModel {
	nights: Night[];
	naps: Nap[];
}

const sum = (a: number | null, b: number | null): number | null => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

/**
 * A night with the naps from its day folded in: time asleep, in bed, awake and in each stage
 * add up, as WHOOP's own day total does. Scores (performance, efficiency, consistency) and the
 * sleep need belong to the night alone, so they stay as WHOOP sent them.
 */
function withNaps(night: Night, naps: Nap[]): Night {
	return naps.filter(n => n.asleep != null).reduce<Night>((total, nap) => ({
		...total,
		asleep: sum(total.asleep, nap.asleep), inBed: sum(total.inBed, nap.inBed), awake: sum(total.awake, nap.awake), noData: sum(total.noData, nap.noData),
		deep: sum(total.deep, nap.deep), rem: sum(total.rem, nap.rem), light: sum(total.light, nap.light),
		cycles: sum(total.cycles, nap.cycles), disturbances: sum(total.disturbances, nap.disturbances),
		napAsleep: sum(total.napAsleep, nap.asleep),
	}), night);
}

/** Last 14 days of sleep, newest first. Each night includes the naps from its day; `naps` lists them all. */
export async function loadSleep(client: WhoopClient, now = Date.now()): Promise<SleepModel> {
	const since = new Date(now - SLEEP_DAYS * DAY_MS).toISOString().slice(0, 10);
	const fetched = await client.sleeps({ start: new Date(Date.parse(since) - CYCLE_LEAD_DAYS * DAY_MS).toISOString() });
	const all = fetched
		.filter((sleep: WhoopSleep) => readable(sleep.start, sleep.end) && sleep.start >= since)
		.sort((a: WhoopSleep, b: WhoopSleep) => Date.parse(b.start) - Date.parse(a.start));
	const naps: Nap[] = all.filter(s => s.nap).map(s => ({
		...sleepView(s),
		key: localDate(s.start, s.timezone_offset),
		date: dayOf(s.start, s.timezone_offset, false),
		start: localTime(s.start, s.timezone_offset),
		end: localTime(s.end as string, s.timezone_offset),
		state: s.score_state,
	}));
	const nights = all.filter(s => !s.nap).map(s => {
		const night: Night = {
			...sleepView(s),
			key: wakeDay(s.start, s.timezone_offset),
			date: dayOf(s.start, s.timezone_offset),
			bed: localTime(s.start, s.timezone_offset),
			wake: localTime(s.end as string, s.timezone_offset),
			state: s.score_state,
			napAsleep: null,
		};
		return night.state === 'SCORED' ? withNaps(night, naps.filter(n => n.key === night.key)) : night;
	});
	return { nights, naps };
}

const esc = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dur = formatDuration;
const pct = (value: number | null): string => num(value, 0, '%');

/** good / mid / low for a percentage, or none when it's missing. */
function grade(value: number | null, good: number, mid: number): string {
	return value == null ? 'none' : value >= good ? 'good' : value >= mid ? 'mid' : 'low';
}

function ring(value: number, size: number, stroke: number, color: string, label?: string): string {
	const r = 50 - stroke / 2;
	const c = 2 * Math.PI * r;
	const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
	return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>`
		+ `<circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--track)" stroke-width="${stroke}"/>`
		+ `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - v)).toFixed(2)}" transform="rotate(-90 50 50)"/></svg>`;
}

const STAGES = [
	{ key: 'deep', label: 'Deep', color: 'var(--deep)' },
	{ key: 'rem', label: 'REM', color: 'var(--rem)' },
	{ key: 'light', label: 'Light', color: 'var(--light)' },
	{ key: 'awake', label: 'Awake', color: 'var(--awake)' },
] as const;

function latest(night: Night): string {
	const scored = night.asleep != null;
	const need = night.need;
	const share = scored && need ? night.asleep! / need : 0;
	const ofNeed = need ? `of ${dur(need)} needed` : 'sleep need unavailable';
	const stageTotal = STAGES.reduce((sum, s) => sum + (night[s.key] ?? 0), 0);
	const split = stageTotal > 0
		? `<div class="split" role="img" aria-label="${STAGES.map(s => `${s.label} ${dur(night[s.key])}`).join(', ')}">${STAGES.filter(s => night[s.key]).map(s => `<span style="flex:${night[s.key]};background:${s.color}"></span>`).join('')}</div>`
		: '';
	const minis = ([['Performance', night.performance, 70, 50], ['Efficiency', night.efficiency, 85, 75], ['Consistency', night.consistency, 70, 50]] as const)
		.map(([name, value, good, mid]) => `<div class="mini">${ring((value ?? 0) / 100, 56, 11, `var(--${grade(value, good, mid)})`, `${name} ${pct(value)}`)}<div><b>${pct(value)}</b><span>${name}</span></div></div>`).join('');
	const facts = [
		night.cycles != null ? `${num(night.cycles)} cycles` : '',
		night.disturbances != null ? `${num(night.disturbances)} disturbances` : '',
		night.respiratory != null ? `${num(night.respiratory, 1)} breaths/min` : '',
		night.debt != null ? `Sleep debt ${dur(night.debt)}` : '',
		night.napAsleep != null ? `Includes ${dur(night.napAsleep)} nap` : '',
	].filter(Boolean).map(f => `<li>${esc(f)}</li>`).join('');
	return `<section class="card last" aria-labelledby="last-title">
    <div class="last-head">
      <div><div class="eyebrow">Last night</div><h1 id="last-title">You slept ${night.state === 'SCORED' ? esc(dur(night.asleep)) : esc(scoreStateLabel(night.state))}</h1></div>
      <div class="when">${esc(night.date)} · ${esc(night.bed)} to ${esc(night.wake)}${night.napAsleep != null ? ' + nap' : ''}</div>
    </div>
    <div class="ring-big" role="img" aria-label="${esc(dur(night.asleep))} asleep, ${esc(ofNeed)}">${ring(share, 232, 9, 'var(--accent)')}<div class="ring-center"><strong>${esc(dur(night.asleep))}</strong><span>${esc(ofNeed)}</span></div></div>
    <div class="side">
      <div class="minis">${minis}</div>
      <div>${split}<ul class="legend">${STAGES.map(s => `<li><b>${esc(dur(night[s.key]))}</b><i style="background:${s.color}"></i>${s.label}${stageTotal ? ` ${Math.round(((night[s.key] ?? 0) / stageTotal) * 100)}%` : ''}</li>`).join('')}</ul></div>
      ${facts ? `<ul class="facts">${facts}</ul>` : ''}
    </div>
  </section>`;
}

function chart(nights: Night[]): string {
	const end = nights[0].key;
	const keys = Array.from({ length: SLEEP_DAYS }, (_, i) => new Date(Date.parse(`${end}T00:00:00Z`) - (SLEEP_DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
	const byKey = new Map(nights.map(n => [n.key, n]));
	const tallest = Math.max(10 * HOUR_MS, ...nights.map(n => Math.max(n.need ?? 0, STAGES.reduce((sum, s) => sum + (n[s.key] ?? 0), 0))));
	const maxHours = Math.ceil(tallest / HOUR_MS / 2) * 2;
	const W = 800, H = 270, left = 34, right = 8, top = 10, bottom = 28;
	const ih = H - top - bottom, slot = (W - left - right) / keys.length, bw = slot * 0.64;
	const y = (ms: number): number => top + ih * (1 - ms / (maxHours * HOUR_MS));
	let svg = '';
	for (let h = 0; h <= maxHours; h += 2) svg += `<line class="grid" x1="${left}" x2="${W - right}" y1="${y(h * HOUR_MS).toFixed(1)}" y2="${y(h * HOUR_MS).toFixed(1)}"/><text x="${left - 8}" y="${(y(h * HOUR_MS) + 4).toFixed(1)}" text-anchor="end">${h}h</text>`;
	keys.forEach((key, i) => {
		const x = left + slot * i + (slot - bw) / 2;
		svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${Number(key.slice(8))}</text>`;
		const n = byKey.get(key);
		if (!n) {
			svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${y(30 * 60_000).toFixed(1)}" text-anchor="middle" class="gap">none</text>`;
			return;
		}
		let acc = 0;
		let bar = `<g><title>${esc(n.date)}: ${esc(dur(n.asleep))} asleep, ${esc(dur(n.need))} needed</title>`;
		for (const s of STAGES) {
			const ms = n[s.key] ?? 0;
			if (!ms) continue;
			const topY = y(acc + ms);
			bar += `<rect x="${x.toFixed(1)}" y="${(topY + 0.5).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(y(acc) - topY - 1, 1).toFixed(1)}" fill="${s.color}" rx="2"/>`;
			acc += ms;
		}
		if (n.need != null) bar += `<line class="need" x1="${(x - 4).toFixed(1)}" x2="${(x + bw + 4).toFixed(1)}" y1="${y(n.need).toFixed(1)}" y2="${y(n.need).toFixed(1)}"/>`;
		svg += `${bar}</g>`;
	});
	return `<section class="card" aria-labelledby="trend-title">
    <div class="sec-head"><h2 id="trend-title">Last ${SLEEP_DAYS} nights</h2><p>Hours by stage. The line is what your body needed.</p></div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Stacked bars of deep, REM, light and awake time for each of the last ${SLEEP_DAYS} nights, with the sleep need marked">${svg}</svg></div>
    <ul class="key">${STAGES.map(s => `<li><i style="background:${s.color}"></i>${s.label}</li>`).join('')}<li><i class="tick"></i>Sleep need</li></ul>
    ${averages(nights)}
  </section>`;
}

function averages(nights: Night[]): string {
	const avg = (pick: (n: Night) => number | null, format: (v: number) => string): string => {
		const { value } = mean(nights.map(pick));
		return value == null ? MISSING : format(value);
	};
	const whole = (v: number): string => `${v.toFixed(0)}%`;
	const items: [string, string][] = [
		['Asleep', avg(n => n.asleep, dur)], ['Deep', avg(n => n.deep, dur)], ['REM', avg(n => n.rem, dur)], ['Light', avg(n => n.light, dur)],
		['Awake', avg(n => n.awake, dur)], ['Performance', avg(n => n.performance, whole)], ['Efficiency', avg(n => n.efficiency, whole)],
		['Consistency', avg(n => n.consistency, whole)], ['Breathing', avg(n => n.respiratory, v => `${v.toFixed(1)} /min`)],
		['Disturbances', avg(n => n.disturbances, v => v.toFixed(1))], ['Needed', avg(n => n.need, dur)],
	];
	return `<h3 class="sub">Average over ${nights.length} night${nights.length === 1 ? '' : 's'}</h3><div class="avgs">${items.map(([k, v]) => `<div class="avg"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
}

function grid(head: string[], rows: string[][]): string {
	return `<div class="scroll"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.join('')}</tr>`).join('')}</tbody></table></div>`;
}

const cell = (value: string, tone = ''): string => `<td${tone && tone !== 'none' ? ` class="${tone}"` : ''}>${esc(value)}</td>`;

function tables(nights: Night[], naps: Nap[]): string {
	const asleep = (n: Night | Nap): string => (n.state === 'SCORED' ? dur(n.asleep) : scoreStateLabel(n.state));
	const nightRows = nights.map(n => [
		cell(n.date), cell(n.bed), cell(n.wake), `<td><b>${esc(asleep(n))}</b></td>`, cell(dur(n.napAsleep)), cell(dur(n.inBed)), cell(dur(n.deep)), cell(dur(n.rem)), cell(dur(n.light)), cell(dur(n.awake)),
		cell(pct(n.performance), grade(n.performance, 70, 50)), cell(pct(n.efficiency), grade(n.efficiency, 90, 80)), cell(pct(n.consistency), grade(n.consistency, 70, 55)),
		cell(num(n.cycles)), cell(num(n.disturbances)), cell(num(n.respiratory, 1)), cell(dur(n.noData)),
	]);
	const needRows = nights.map(n => {
		const gap = n.asleep != null && n.need != null ? n.asleep - n.need : null;
		return [cell(n.date), `<td><b>${esc(dur(n.need))}</b></td>`, cell(dur(n.baseline)), cell(dur(n.debt)), cell(dur(n.strainNeed)),
			cell(dur(n.napCredit == null ? null : Math.abs(n.napCredit))), cell(dur(n.asleep)), cell(gap == null ? MISSING : `${gap >= 0 ? '+' : '−'}${dur(Math.abs(gap))}`, gap == null ? '' : gap >= 0 ? 'good' : 'low')];
	});
	const napRows = naps.map(n => [cell(n.date), cell(n.start), cell(n.end), `<td><b>${esc(asleep(n))}</b></td>`, cell(dur(n.inBed))]);
	return `<section class="card" aria-labelledby="data-title">
    <h2 id="data-title">Every night</h2>
    ${grid(['Date', 'Bed', 'Wake', 'Asleep', 'Nap', 'In bed', 'Deep', 'REM', 'Light', 'Awake', 'Performance', 'Efficiency', 'Consistency', 'Cycles', 'Disturbances', 'Breathing /min', 'No data'], nightRows)}
    <p class="note">Asleep is deep + REM + light, with the day's naps included. Scores are the night's alone.</p>
    <details><summary>Sleep need</summary>${grid(['Date', 'Needed', 'Baseline', 'Debt', 'From strain', 'Nap credit', 'Asleep', 'Gap'], needRows)}<p class="note">Needed = baseline + debt + from strain − nap credit. Gap = asleep − needed.</p></details>
    ${naps.length ? `<details><summary>Naps (${naps.length})</summary>${grid(['Date', 'Start', 'End', 'Asleep', 'In bed'], napRows)}<p class="note">Each nap is already counted in its day's totals above.</p></details>` : ''}
  </section>`;
}

/** The three sleep cards, or one line when WHOOP has no sleep in the period. */
export function renderSleep({ nights, naps }: SleepModel): string {
	if (nights.length === 0) {
		return `<section class="card"><div class="eyebrow">Your sleep</div><h1>No sleep in the last ${SLEEP_DAYS} days</h1><p class="muted">WHOOP has not recorded a night in this period.</p></section>`;
	}
	return `${latest(nights[0])}\n  ${chart(nights)}\n  ${tables(nights, naps)}`;
}
