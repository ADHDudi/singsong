/* SingSong — guess the Israeli hit from the shortest clip. */
(() => {
  'use strict';

  const CLIPS = [0.5, 1, 3, 6, 10, 20];
  const MAX = CLIPS[CLIPS.length - 1];
  const KEY = 'singsong.v1';

  const $ = (id) => document.getElementById(id);
  const el = {
    loading: $('loading'), game: $('game'), reveal: $('reveal'),
    tries: $('tries'), barOpen: $('barOpen'), barFill: $('barFill'), barMarks: $('barMarks'),
    clipLen: $('clipLen'), clipMax: $('clipMax'), playBtn: $('playBtn'),
    input: $('guessInput'), suggest: $('suggest'), skipBtn: $('skipBtn'), guessBtn: $('guessBtn'),
    roundInfo: $('roundInfo'), total: $('total'), avg: $('avg'), played: $('played'),
    resultTag: $('resultTag'), cover: $('cover'), songTitle: $('songTitle'), songArtist: $('songArtist'),
    miniTries: $('miniTries'), fullBtn: $('fullBtn'), fullFill: $('fullFill'),
    nextBtn: $('nextBtn'), appleLink: $('appleLink'),
    help: $('help'), helpBtn: $('helpBtn'), resetBtn: $('resetBtn'), audio: $('audio'),
  };

  // ---------- text helpers ----------
  const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[֑-ׇ]/g, '')
      .replace(/[ךםןףץ]/g, (c) => FINALS[c])
      .replace(/[׳״'"`׳״.,!?:;()[\]{}\-–—_/\\&+]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  const sec = (n) => n + ' שנ׳';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- storage ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: play on without saving */ }
  }

  let songs = [];
  let byId = new Map();
  let state = load();
  // state: { total, played, order: [ids], pos, round: { id, tries: [{k, id, t}] } }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Keep the play order across visits. New songs join the rest of this pass;
  // songs that left the list are dropped.
  function syncOrder() {
    const ids = songs.map((s) => s.id);
    const have = new Set(ids);
    let order = Array.isArray(state.order) ? state.order.filter((id) => have.has(id)) : [];
    let pos = Math.min(state.pos | 0, order.length);
    const inOrder = new Set(order);
    const fresh = shuffle(ids.filter((id) => !inOrder.has(id)));
    if (fresh.length) {
      const rest = shuffle(order.slice(pos).concat(fresh));
      order = order.slice(0, pos).concat(rest);
    }
    state.order = order;
    state.pos = pos;
  }

  function nextSongId() {
    if (state.pos >= state.order.length) { // the whole list has played: start a new pass
      const last = state.order[state.order.length - 1];
      state.order = shuffle(songs.map((s) => s.id));
      if (state.order.length > 1 && state.order[0] === last) state.order.push(state.order.shift());
      state.pos = 0;
    }
    return state.order[state.pos++];
  }

  // ---------- audio ----------
  const audio = el.audio;
  let mode = null; // 'clip' | 'full'
  let stopAt = 0;
  let raf = 0;
  let triedLookup = false;

  function stopAudio() {
    cancelAnimationFrame(raf);
    audio.pause();
    mode = null;
    el.playBtn.classList.remove('on');
    el.fullBtn.classList.remove('on');
    el.barFill.style.width = '0';
  }

  function tick() {
    const t = audio.currentTime;
    if (mode === 'clip') {
      el.barFill.style.width = Math.min(100, (t / MAX) * 100) + '%';
      if (t >= stopAt) { stopAudio(); return; }
    } else if (mode === 'full') {
      const d = audio.duration || 30;
      el.fullFill.style.width = Math.min(100, (t / d) * 100) + '%';
    }
    raf = requestAnimationFrame(tick);
  }

  async function playFrom0(m) {
    stopAudio();
    mode = m;
    try {
      audio.currentTime = 0;
    } catch { /* not loaded yet */ }
    try {
      await audio.play();
      raf = requestAnimationFrame(tick);
      (m === 'clip' ? el.playBtn : el.fullBtn).classList.add('on');
    } catch (e) {
      mode = null;
      console.warn('play failed', e);
    }
  }

  function setSource(song) {
    triedLookup = false;
    audio.src = song.p;
    audio.load();
  }

  // Preview links can change. If one fails, ask Apple for the current link once.
  audio.addEventListener('error', () => {
    const song = current();
    if (!song || triedLookup) return;
    triedLookup = true;
    const cb = 'ss_cb_' + Date.now();
    const s = document.createElement('script');
    window[cb] = (data) => {
      delete window[cb]; s.remove();
      const r = data && data.results && data.results[0];
      if (r && r.previewUrl) { song.p = r.previewUrl; audio.src = r.previewUrl; audio.load(); }
    };
    s.src = `https://itunes.apple.com/lookup?id=${song.id}&country=il&callback=${cb}`;
    document.head.appendChild(s);
  });
  audio.addEventListener('ended', stopAudio);

  // ---------- round ----------
  const current = () => state.round && byId.get(state.round.id);
  const triesUsed = () => state.round.tries.length;
  const finished = () => {
    const r = state.round;
    return r.tries.some((t) => t.k === 'right') || r.tries.length >= CLIPS.length;
  };

  function newRound() {
    state.round = { id: nextSongId(), tries: [] };
    save();
    showRound();
  }

  function showRound() {
    const song = current();
    if (!song) { newRound(); return; }
    setSource(song);
    if (finished()) { showReveal(false); return; }
    el.reveal.hidden = true;
    el.game.hidden = false;
    clearGuess();
    renderTries();
    renderBar();
    const n = songs.length;
    el.roundInfo.textContent = `שיר ${state.pos} מתוך ${n} בסבב הזה`;
  }

  function renderTries() {
    const r = state.round;
    el.tries.innerHTML = CLIPS.map((c, i) => {
      const t = r.tries[i];
      if (!t) {
        const cls = i === r.tries.length ? 'current' : '';
        return `<li class="${cls}"><span class="mark"></span><span class="txt"></span><span class="sec">${sec(c)}</span></li>`;
      }
      const s = t.id && byId.get(t.id);
      const label = t.k === 'skip' ? 'דילוג' : s ? `${s.t} · ${s.a}` : '';
      const mark = { skip: '⤼', wrong: '✕', singer: '≈', right: '✓' }[t.k];
      const chip = t.k === 'singer' ? '<span class="chip singer">זמר נכון</span>' : '';
      return `<li class="${t.k}"><span class="mark">${mark}</span><span class="txt">${esc(label)}</span>${chip}<span class="sec">${sec(c)}</span></li>`;
    }).join('');
  }

  function renderBar() {
    const clip = CLIPS[Math.min(triesUsed(), CLIPS.length - 1)];
    el.barOpen.style.width = (clip / MAX) * 100 + '%';
    el.barMarks.innerHTML = CLIPS.slice(0, -1).map((c) => `<span style="inset-inline-start:${(c / MAX) * 100}%"></span>`).join('');
    el.clipLen.textContent = sec(clip);
    el.clipMax.textContent = sec(MAX);
    el.skipBtn.textContent = triesUsed() >= CLIPS.length - 1
      ? 'מוותר/ת'
      : `דילוג (+${CLIPS[triesUsed() + 1] - clip} שנ׳)`;
  }

  function addTry(k, id) {
    stopAudio();
    state.round.tries.push({ k, id });
    const won = k === 'right';
    if (won || state.round.tries.length >= CLIPS.length) {
      const pts = won ? CLIPS.length + 1 - state.round.tries.length : 0;
      state.round.pts = pts;
      state.total = (state.total | 0) + pts;
      state.played = (state.played | 0) + 1;
      save();
      renderScore();
      showReveal(true);
      return;
    }
    save();
    clearGuess();
    renderTries();
    renderBar();
  }

  function judge(guessId) {
    const ans = current();
    const g = byId.get(guessId);
    if (!g) return 'wrong';
    if (g.id === ans.id || (norm(g.t) === norm(ans.t) && g.ak === ans.ak)) return 'right';
    if (g.ak === ans.ak || norm(g.a) === norm(ans.a)) return 'singer';
    return 'wrong';
  }

  // ---------- reveal ----------
  function showReveal(autoplay) {
    const song = current();
    const r = state.round;
    const pts = r.pts | 0;
    el.game.hidden = true;
    el.reveal.hidden = false;
    el.resultTag.className = 'result-tag' + (pts ? '' : ' miss');
    el.resultTag.textContent = pts
      ? `+${pts} ${pts === 1 ? 'נקודה' : 'נקודות'} · ${sec(CLIPS[r.tries.length - 1])}`
      : 'הפעם לא';
    el.cover.hidden = !song.img;
    if (song.img) el.cover.src = song.img;
    el.cover.alt = `עטיפה: ${song.t}`;
    el.songTitle.textContent = song.t;
    el.songArtist.textContent = song.a + (song.y ? ` · ${song.y}` : '');
    el.miniTries.innerHTML = CLIPS.map((_, i) => `<span class="${r.tries[i] ? r.tries[i].k : ''}"></span>`).join('');
    el.appleLink.href = song.url || 'https://music.apple.com/il/';
    el.fullFill.style.width = '0';
    if (autoplay) playFrom0('full');
    el.nextBtn.focus({ preventScroll: true });
  }

  function renderScore() {
    const played = state.played | 0;
    const total = state.total | 0;
    el.total.textContent = total.toLocaleString('he-IL');
    el.played.textContent = played.toLocaleString('he-IL');
    el.avg.textContent = played ? (total / played).toFixed(1) : '0';
  }

  // ---------- guessing ----------
  let picked = null;
  let matches = [];
  let active = -1;

  function clearGuess() {
    picked = null;
    el.input.value = '';
    el.guessBtn.disabled = true;
    hideSuggest();
  }

  function hideSuggest() {
    el.suggest.hidden = true;
    el.input.setAttribute('aria-expanded', 'false');
    matches = []; active = -1;
  }

  function search(q) {
    const nq = norm(q);
    if (nq.length < 2) return [];
    const out = [];
    for (const s of songs) {
      const t = s._t, a = s._a;
      let score = -1;
      if (t.startsWith(nq)) score = 0;
      else if (t.includes(' ' + nq)) score = 1;
      else if (a.startsWith(nq) || a.includes(' ' + nq)) score = 2;
      else if (t.includes(nq)) score = 3;
      else if ((t + ' ' + a).includes(nq)) score = 4;
      if (score >= 0) out.push([score, s]);
    }
    out.sort((x, y) => x[0] - y[0] || x[1].t.localeCompare(y[1].t, 'he'));
    return out.slice(0, 40).map((x) => x[1]);
  }

  function renderSuggest() {
    const q = el.input.value;
    if (norm(q).length < 2) { hideSuggest(); return; }
    matches = search(q);
    active = matches.length ? 0 : -1;
    el.suggest.innerHTML = matches.length
      ? matches.map((s, i) => `<li role="option" id="opt${i}" data-i="${i}" aria-selected="${i === active}">${esc(s.t)}<small>${esc(s.a)}</small></li>`).join('')
      : '<li class="none">אין שיר כזה ברשימה</li>';
    el.suggest.hidden = false;
    el.input.setAttribute('aria-expanded', 'true');
  }

  function setActive(i) {
    if (!matches.length) return;
    active = (i + matches.length) % matches.length;
    [...el.suggest.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === active)));
    const li = el.suggest.children[active];
    if (li) li.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    const s = matches[i];
    if (!s) return;
    picked = s;
    el.input.value = `${s.t} · ${s.a}`;
    el.guessBtn.disabled = false;
    hideSuggest();
  }

  function submitGuess() {
    if (!picked) { if (matches.length) pick(active < 0 ? 0 : active); return; }
    if (state.round.tries.some((t) => t.id === picked.id)) { clearGuess(); return; }
    addTry(judge(picked.id), picked.id);
  }

  // ---------- events ----------
  el.input.addEventListener('input', () => {
    picked = null;
    el.guessBtn.disabled = true;
    renderSuggest();
  });
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (!el.suggest.hidden && matches.length) pick(active);
      else if (picked) submitGuess();
    } else if (e.key === 'Escape') hideSuggest();
  });
  el.suggest.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) { e.preventDefault(); pick(Number(li.dataset.i)); }
  });
  el.input.addEventListener('blur', () => setTimeout(hideSuggest, 150));

  el.guessBtn.addEventListener('click', submitGuess);
  el.skipBtn.addEventListener('click', () => addTry('skip'));
  el.playBtn.addEventListener('click', () => {
    if (mode === 'clip') { stopAudio(); return; }
    stopAt = CLIPS[Math.min(triesUsed(), CLIPS.length - 1)];
    playFrom0('clip');
  });
  el.fullBtn.addEventListener('click', () => (mode === 'full' ? stopAudio() : playFrom0('full')));
  el.nextBtn.addEventListener('click', () => { stopAudio(); newRound(); el.playBtn.focus({ preventScroll: true }); });

  el.helpBtn.addEventListener('click', () => el.help.showModal());
  let resetArmed = false;
  el.resetBtn.addEventListener('click', () => {
    if (!resetArmed) { resetArmed = true; el.resetBtn.textContent = 'בטוח? לחצו שוב'; return; }
    state.total = 0; state.played = 0;
    save(); renderScore();
    resetArmed = false; el.resetBtn.textContent = 'איפוס ניקוד';
    el.help.close();
  });
  el.help.addEventListener('close', () => { resetArmed = false; el.resetBtn.textContent = 'איפוס ניקוד'; });

  document.addEventListener('keydown', (e) => {
    if (e.target === el.input || el.help.open) return;
    if (e.key === ' ' && !el.game.hidden) { e.preventDefault(); el.playBtn.click(); }
  });

  // ---------- start ----------
  fetch('songs.json', { cache: 'no-cache' })
    .then((r) => r.json())
    .then((data) => {
      songs = (data.songs || []).filter((s) => s && s.id && s.p && s.t);
      if (!songs.length) throw new Error('empty list');
      songs.forEach((s) => { s._t = norm(s.t); s._a = norm(s.a); });
      byId = new Map(songs.map((s) => [s.id, s]));
      syncOrder();
      el.loading.hidden = true;
      renderScore();
      if (!state.seenHelp) { state.seenHelp = 1; el.help.showModal(); }
      if (state.round && byId.has(state.round.id)) showRound(); else newRound();
    })
    .catch((e) => {
      console.error(e);
      el.loading.textContent = 'רשימת השירים עוד לא מוכנה. נסו שוב בעוד כמה דקות.';
    });
})();
