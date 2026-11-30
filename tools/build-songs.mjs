// Builds songs.json from data/seeds.txt using the iTunes Search API (Israel store).
// Run: node tools/build-songs.mjs
// Needs Node 18+ (global fetch). Runs in GitHub Actions.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const SEEDS = 'data/seeds.txt';
const OUT = 'songs.json';
const REPORT = 'data/report.md';
const DELAY_MS = 3200; // iTunes allows roughly 20 calls a minute

const JUNK = /(live|remix|rmx|mix\)|version|instrumental|karaoke|acoustic|medley|demo|edit\)|לייב|הופעה|רמיקס|מחרוזת|קריוקי|גרסה|גירסה|אקוסטי|בהופעה|פלייבק|מיקס)/i;

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '') // niqqud and cantillation
    .replace(/[ךםןףץ]/g, (c) => ({ 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }[c]))
    .replace(/[׳״'"`׳״.,!?:;()\[\]{}\-–—_/\\&+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function baseTitle(name) {
  return String(name || '')
    .replace(/\s*[\(\[].*?[\)\]]\s*/g, ' ')
    .replace(/\s+[-–—]\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSeeds(text) {
  const artists = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('@')) {
      const parts = line.slice(1).split('|').map((s) => s.trim()).filter(Boolean);
      let n = 8;
      if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) n = Number(parts.pop());
      cur = { names: parts, n, plus: [], minus: [] };
      artists.push(cur);
    } else if (cur && line.startsWith('+')) cur.plus.push(line.slice(1).trim());
    else if (cur && line.startsWith('-')) cur.minus.push(line.slice(1).trim());
  }
  return artists;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function search(params) {
  const url = 'https://itunes.apple.com/search?' + new URLSearchParams({
    country: 'il', media: 'music', entity: 'song', limit: '200', ...params,
  });
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(DELAY_MS * (attempt === 0 ? 1 : attempt * 6));
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()).results || [];
      console.warn(`  HTTP ${res.status}, retrying`);
    } catch (e) {
      console.warn(`  ${e.message}, retrying`);
    }
  }
  throw new Error('iTunes search failed: ' + url);
}

const hasHebrew = (s) => /[֐-׿]/.test(s);

function artistMatches(artistName, names) {
  const a = norm(artistName);
  return names.some((n) => a.includes(norm(n)));
}

function goodTrack(t) {
  return t.kind === 'song' && !!t.previewUrl && !JUNK.test(t.trackName) && !/live|לייב|הופעה/i.test(t.collectionName || '');
}

function toSong(t, artistIdx, displayArtist) {
  return {
    id: t.trackId,
    t: baseTitle(t.trackName),
    a: displayArtist,
    ak: artistIdx,
    p: t.previewUrl,
    img: (t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
    url: t.trackViewUrl,
    y: t.releaseDate ? Number(t.releaseDate.slice(0, 4)) : undefined,
  };
}

async function main() {
  const artists = parseSeeds(readFileSync(SEEDS, 'utf8'));
  const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { songs: [] };
  const songs = [];
  const seenIds = new Set();
  const seenTitles = new Set(); // artist + title
  const report = [];

  for (let i = 0; i < artists.length; i++) {
    const art = artists[i];
    const display = art.names[0];
    console.log(`[${i + 1}/${artists.length}] ${display} (want ${art.n})`);
    const minus = new Set(art.minus.map(norm));
    const picked = [];
    const missingPlus = [];
    const add = (t) => {
      const title = baseTitle(t.trackName);
      const key = display + '|' + norm(title);
      if (seenIds.has(t.trackId) || seenTitles.has(key) || minus.has(norm(title))) return false;
      seenIds.add(t.trackId);
      seenTitles.add(key);
      picked.push(toSong(t, i, display));
      return true;
    };

    try {
      // Hebrew titles only when the singer has a Hebrew name: players guess in Hebrew.
      const wantHebrew = hasHebrew(display);
      const usable = (t) => goodTrack(t) && (!wantHebrew || hasHebrew(t.trackName));
      let results = [];
      const seenArtists = new Set();
      search: for (const attribute of ['artistTerm', '']) {
        for (const name of art.names) {
          const raw = await search(attribute ? { term: name, attribute } : { term: name });
          raw.slice(0, 30).forEach((t) => seenArtists.add(t.artistName));
          results = raw.filter((t) => artistMatches(t.artistName, art.names));
          if (results.filter(usable).length) break search;
        }
      }
      if (!results.length) {
        report.push(`- **${display}**: Apple names seen instead: ${[...seenArtists].slice(0, 8).join(', ') || 'none'}`);
      }

      for (const title of art.plus) {
        const nt = norm(title);
        let hit = results.find((t) => usable(t) && norm(baseTitle(t.trackName)) === nt);
        if (!hit) {
          const more = await search({ term: `${display} ${title}`, limit: '25' });
          hit = more.find((t) => usable(t) && artistMatches(t.artistName, art.names) && norm(baseTitle(t.trackName)) === nt);
        }
        if (hit) add(hit); else missingPlus.push(title);
      }

      for (const t of results) {
        if (picked.length >= art.n) break;
        if (usable(t)) add(t);
      }
    } catch (e) {
      console.warn('  ' + e.message + ' — keeping last good songs for this singer');
      for (const s of old.songs.filter((s) => s.a === display)) {
        if (!seenIds.has(s.id)) { seenIds.add(s.id); picked.push({ ...s, ak: i }); }
      }
      report.push(`- ⚠️ **${display}**: lookup failed, kept ${picked.length} songs from the last build`);
    }

    songs.push(...picked);
    const latin = picked.filter((s) => !hasHebrew(s.t)).map((s) => s.t);
    if (picked.length < art.n) report.push(`- **${display}**: found ${picked.length} of ${art.n}`);
    if (missingPlus.length) report.push(`- **${display}**: not found: ${missingPlus.join(', ')}`);
    if (latin.length) report.push(`- **${display}**: titles in English letters: ${latin.join(', ')}`);
    console.log(`  -> ${picked.length}`);
  }

  writeFileSync(OUT, JSON.stringify({ built: new Date().toISOString(), count: songs.length, songs }) + '\n');
  writeFileSync(REPORT, [
    '# Song list report',
    '',
    `Built ${new Date().toISOString()}: **${songs.length} songs** from ${artists.length} singers.`,
    '',
    '## Things to look at',
    '',
    ...(report.length ? report : ['Nothing. Every singer got the songs asked for.']),
    '',
    '## Songs per singer',
    '',
    ...artists.map((a, i) => `- ${a.names[0]}: ${songs.filter((s) => s.ak === i).map((s) => s.t).join(' · ')}`),
    '',
  ].join('\n'));
  console.log(`Done: ${songs.length} songs`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
