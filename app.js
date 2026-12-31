// UI for the NeetCode 150 review tracker. Only the raw attempt log is stored;
// scores and due dates are recomputed from it on every render (see srs.js).

const STORE_KEY = "nc150-tracker-v1";
const TIMER_KEY = "nc150-timer";
const TOPICS = Object.keys(NEETCODE_150);
const $ = (sel) => document.querySelector(sel);

// ---------- storage ----------

function emptyStore() {
  // `deleted` holds "slug@isoDate" keys for removed attempts, so merging an older
  // copy (browser storage, another machine's progress.json) can't resurrect them.
  return { version: 1, settings: structuredClone(DEFAULT_SETTINGS), problems: {}, deleted: [], lastExport: null };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyStore();
    const data = JSON.parse(raw);
    data.settings = { ...structuredClone(DEFAULT_SETTINGS), ...data.settings };
    data.problems ??= {};
    data.deleted ??= [];
    return data;
  } catch (e) {
    console.error("Could not load saved data", e);
    return emptyStore();
  }
}

let store = load();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (e) {
    toast("Could not save — export your data now!");
  }
  scheduleFileWrite();
}

const attemptKey = (slug, date) => `${slug}@${new Date(date).toISOString()}`;

function tombstone(slug, attempts) {
  store.deleted.push(...attempts.map((a) => attemptKey(slug, a.date)));
}

// ---------- derived data ----------

function attemptsOf(slug) {
  return store.problems[slug]?.attempts ?? [];
}

function rotationSlugs() {
  return Object.keys(store.problems).filter((slug) => PROBLEMS[slug] && attemptsOf(slug).length);
}

// When each problem in the rotation was first attempted.
function rotationStarts() {
  return rotationSlugs().map((slug) => Math.min(...attemptsOf(slug).map((a) => new Date(a.date).getTime())));
}

function infoFor(slug, now = Date.now(), starts = rotationStarts()) {
  return analyze(attemptsOf(slug), PROBLEMS[slug].difficulty, now, store.settings, starts);
}

function rotation(now = Date.now()) {
  const starts = rotationStarts();
  return rotationSlugs().map((slug) => ({ ...PROBLEMS[slug], info: infoFor(slug, now, starts) }));
}

// ---------- formatting ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => Math.round(x * 100) + "%";
// Colour is reserved for understanding: a tone class sets --c, and marks (meters, dots,
// curves) paint with it. Text stays in ink.
const scoreTone = (x) => `t-${x >= 0.85 ? "good" : x >= 0.7 ? "ok" : "bad"}`;
const GRADE_TONE = { clean: "t-good", slow: "t-ok", failed: "t-bad" };

function ago(days) {
  if (days < 1) return "today";
  const d = Math.floor(days);
  return d === 1 ? "yesterday" : `${d}d ago`;
}

function dueText(info) {
  if (info.isDue) {
    const over = (Date.now() - info.dueAt) / DAY_MS;
    return over >= 1 ? `overdue ${Math.floor(over)}d` : "due now";
  }
  const days = Math.ceil((info.dueAt - Date.now()) / DAY_MS);
  return `due in ${days}d`;
}

const lcUrl = (p) => `https://leetcode.com/problems/${p.slug}/`;
const label = (p) => `${p.number}. ${p.title}`;
const lcLink = (p) => `<a class="title" href="${lcUrl(p)}" target="_blank" rel="noopener">${esc(label(p))}</a>`;
const icon = (path, cls = "") => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const ICONS = { play: "M8 5v14l11-7z", check: "m5 12.5 4.5 4.5L19 7.5", chevron: "m6 9 6 6 6-6", close: "M6 6l12 12M18 6 6 18", external: "M7 17 17 7M9 7h8v8" };
const DIFF_LEVEL = { Easy: 1, Medium: 2, Hard: 3 };
const diffTag = (d) => `<span class="diff"><svg viewBox="0 0 13 11" aria-hidden="true">${[1, 2, 3].map((n) =>
  `<rect x="${(n - 1) * 5}" y="${9 - n * 3}" width="3" height="${2 + n * 3}" rx="1"${n > DIFF_LEVEL[d] ? ' class="off"' : ""}/>`).join("")}</svg>${d}</span>`;
const track = (x) => `<span class="track"><i style="--v:${x}"></i></span>`;
const meter = (x) => `<span class="meter ${scoreTone(x)}">${track(x)}${pct(x)}</span>`;
const grade = (g) => `<span class="grade ${GRADE_TONE[g]}">${g}</span>`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fmtDate = (d) => {
  const x = new Date(d);
  const pad = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`;
};

// An open modal covers everything outside it, so the toast and tooltip move inside.
const topLayer = () => $("#sheet[open]") ?? document.body;

function toast(msg) {
  const t = $("#toast");
  topLayer().append(t);
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------- tabs ----------

let activeTab = "review";

function showTab(tab) {
  if (tab !== activeTab) window.scrollTo(0, 0);
  activeTab = tab;
  document.querySelectorAll("nav button").forEach((x) => {
    const on = x.dataset.tab === tab;
    x.classList.toggle("active", on);
    on ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current");
  });
  for (const t of ["review", "problems", "summary", "settings"]) $(`#tab-${t}`).hidden = t !== activeTab;
  render();
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// The top-bar search always filters the Problems list, jumping there if needed.
$("#q").addEventListener("input", (e) => {
  filter.q = e.target.value.toLowerCase();
  activeTab === "problems" ? renderProblems() : showTab("problems");
});

function render() {
  // Removing a problem mid-timer would otherwise leave a stopwatch with no card to stop it.
  if (timer && !attemptsOf(timer.slug).length) setTimer(null);
  renderChrome();
  if (activeTab === "review") renderReview();
  if (activeTab === "problems") renderProblems();
  if (activeTab === "summary") renderSummary();
  if (activeTab === "settings") renderSettings();
  if ($("#sheet").open) renderSheet();
}

// Everything outside the active tab: nav counts, the start/timer button and the banner.
function renderChrome() {
  const items = rotation();
  $("#tip").hidden = true;
  $("#due-badge").textContent = items.filter((i) => i.info.isDue).length || "";
  $("#done-badge").textContent = items.length || "";
  $("#start").innerHTML = timer
    ? `<span class="live-dot"></span><span class="num" data-timer>${timerText()}</span><span class="name">${esc(PROBLEMS[timer.slug].title)}</span>`
    : `${icon(ICONS.play, "solid")}<span>Start<span class="long"> review</span></span>`;
  $("#start").setAttribute("aria-label", timer ? `Timer running: ${PROBLEMS[timer.slug].title}` : "Start review");
  renderBanner();
}

function renderBanner() {
  const n = Object.keys(store.problems).length;
  const stale = !store.lastExport || Date.now() - store.lastExport > 7 * DAY_MS;
  const banner = (msg, buttons) => `<div class="banner"><span>${msg}</span><div class="actions">${buttons}</div></div>`;
  let html = "";
  if (fileSync.status === "needs-permission") {
    html = banner(`Reconnect <strong>${esc(fileSync.name)}</strong> to keep saving your progress to it.`,
      `<button class="btn sm" data-act="file-reconnect">Reconnect</button>`);
  } else if (fileSync.status === "error") {
    html = banner(`Couldn't read <strong>${esc(fileSync.name)}</strong>, so it was left untouched. Pick a valid progress file.`,
      `<button class="btn sm" data-act="file-open">Open file…</button>`);
  } else if (fileSync.status === "off" && fileSync.supported && n >= 1) {
    html = banner("Your history is only in this browser. Save it to a <strong>progress.json</strong> you can commit.",
      `<button class="btn sm" data-act="file-create">Create progress.json</button>
       <button class="btn sm quiet" data-act="file-open">Open existing…</button>`);
  } else if (fileSync.status === "off" && n >= 3 && stale) {
    html = banner("Your history lives only in this browser. Download <strong>progress.json</strong> now and then.",
      `<button class="btn sm" data-act="download-file">Download progress.json</button>`);
  }
  $("#banner").innerHTML = html;
}

// ---------- timer ----------
// A single running stopwatch, persisted so a page refresh doesn't lose it.

let timer = (() => {
  try { return JSON.parse(localStorage.getItem(TIMER_KEY)); } catch { return null; }
})();

function setTimer(t) {
  timer = t;
  try { t ? localStorage.setItem(TIMER_KEY, JSON.stringify(t)) : localStorage.removeItem(TIMER_KEY); } catch {}
}

function timerText() {
  const s = Math.floor((Date.now() - timer.start) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

setInterval(() => {
  if (timer) document.querySelectorAll("[data-timer]").forEach((el) => { el.textContent = timerText(); });
}, 1000);

// ---------- review tab ----------

const skipped = new Set();

function renderReview() {
  const el = $("#tab-review");
  const items = rotation();
  if (!items.length) {
    el.innerHTML = `<div class="panel empty"><h2>No problems in your rotation yet</h2>
      <p>Solve a problem on NeetCode, then mark it completed in the Problems tab. It will start showing up here for review.</p>
      <button class="btn primary" data-act="fab-review">Browse problems</button></div>`;
    return;
  }
  const due = items.filter((i) => i.info.isDue);
  const pool = sessionPool(items).filter((i) => !skipped.has(i.slug));
  let session = pickSession(pool, store.settings.sessionSize);
  // The problem being timed always leads, even if it would no longer be picked.
  const running = items.find((i) => i.slug === timer?.slug);
  if (running) session = [running, ...session.filter((i) => i !== running)].slice(0, store.settings.sessionSize);
  const [lead, ...rest] = session;

  el.innerHTML = `
    <div class="page-head"><div>
      <h1>Today's session</h1>
      <p>${due.length} due · ${items.length} in rotation${
        due.length ? "" : " · nothing is due, so these are the closest if you want extra practice"}</p>
    </div></div>
    ${lead ? leadCard(lead) : `<div class="panel empty"><h2>All skipped</h2><p>You skipped everything in today's session.</p>
      <button class="btn" data-act="unskip">Reset</button></div>`}
    ${rest.length ? `<div class="next-up">${rest.map(sessionCard).join("")}</div>` : ""}
    <div class="section">
      <h2>Full queue</h2>
      ${problemTable([...items].sort((a, b) => priority(b.info) - priority(a.info)))}
    </div>`;
}

const lastSolve = (i) => `<span>${grade(i.lastGrade)} ${ago(i.daysSince)}</span>`;
const facts = (i) => `<div class="meta">${lastSolve(i)}<span>${plural(i.reviews, "solve")}</span><span>${dueText(i)}</span></div>`;
const startButtons = (p, kind) => `
  <button class="btn ${kind}" data-act="start" data-slug="${p.slug}">${icon(ICONS.play, "solid")}Start timer</button>
  <button class="btn" data-act="log" data-slug="${p.slug}">Log</button>`;
const stopButtons = (p) => `
  <button class="btn primary" data-act="stop" data-slug="${p.slug}">Done</button>
  <button class="btn quiet" data-act="cancel-timer">Cancel timer</button>`;
const skipButton = (p) => `<button class="btn quiet" data-act="skip" data-slug="${p.slug}">Skip</button>`;
const isTiming = (p) => timer?.slug === p.slug;

// The big number: understanding, or the stopwatch while this problem is being timed.
const hero = (p) => isTiming(p)
  ? `<div class="hero timer"><b data-timer>${timerText()}</b><span>counts as slow after ${store.settings.slowMinutes[p.difficulty]} minutes</span></div>`
  : `<div class="hero"><b>${pct(p.info.score)}</b><span>chance you'd solve this cleanly right now</span></div>`;

function leadCard(p) {
  return `<div class="panel lead">
    <div class="lead-main">
      ${lcLink(p)}
      <div class="meta">${diffTag(p.difficulty)}<span>${esc(p.topic)}</span></div>
      ${hero(p)}
      ${facts(p.info)}
      <div class="actions">${isTiming(p) ? stopButtons(p) : startButtons(p, "primary") + skipButton(p)}</div>
    </div>
    ${decayCurve(p.info)}
  </div>`;
}

function sessionCard(p) {
  const i = p.info;
  return `<div class="panel">
    <div>${lcLink(p)}</div>
    <div class="meta">${diffTag(p.difficulty)}<span>${esc(p.topic)}</span></div>
    ${meter(i.score)}
    <div class="meta">${lastSolve(i)}<span>${plural(i.reviews, "solve")}</span></div>
    <div class="actions">${startButtons(p, "")}${skipButton(p)}</div>
  </div>`;
}

// The model's forgetting curve since the last solve: solid up to today, faded after.
function decayCurve(i) {
  const span = Math.max(i.daysSince * 1.35, i.stability * 2.5);
  const x = (days) => (days / span) * 100;
  const y = (days) => (1 - recall(i.stability, days)) * 100;
  const path = (from, to) => "M" + Array.from({ length: 41 }, (_, k) => {
    const d = from + ((to - from) * k) / 40;
    return `${x(d).toFixed(2)} ${y(d).toFixed(2)}`;
  }).join("L");
  const now = x(i.daysSince);
  const limit = (1 - TARGET_RECALL) * 100;
  const since = (d) => (d < 2 ? plural(Math.round(d * 24), "hour") : plural(Math.round(d), "day"));
  const hits = Array.from({ length: 30 }, (_, k) => {
    const d = (span * (k + 0.5)) / 30;
    return `<i data-tip="${since(d)} after last solve: ${pct(recall(i.stability, d))}"></i>`;
  }).join("");
  return `<div class="curve ${scoreTone(i.score)}" role="img" aria-label="Forgetting curve: ${pct(i.score)} today, review due at ${pct(TARGET_RECALL)}">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path class="area" d="${path(0, i.daysSince)}L${now} 100L0 100Z"/>
      <path class="limit" d="M0 ${limit}H100"/>
      <path class="ahead" d="${path(i.daysSince, span)}"/>
      <path d="${path(0, i.daysSince)}"/>
    </svg>
    <span class="lbl" style="right:0;bottom:calc(${100 - limit}% + 1px)">Review at ${pct(TARGET_RECALL)}</span>
    ${now > 24 ? `<span class="lbl" style="left:0;top:calc(100% + 6px)">Last solve</span>` : ""}
    <span class="lbl" style="left:max(${now}%, 18px);top:calc(100% + 6px);transform:translateX(-50%)">Today</span>
    <div class="hits">${hits}</div>
    <span class="now" style="left:${now}%;top:${y(i.daysSince)}%"></span>
  </div>`;
}

// Shared by the review queue and the weakest-problems list. Clicking a row opens its sheet.
function problemTable(items) {
  return `<div class="panel"><table>
    <thead><tr><th>Problem</th><th>Topic</th><th>Understanding</th><th>Last solve</th><th>Next review</th><th></th></tr></thead>
    <tbody class="rows">${items.map((p) => `<tr data-act="open" data-slug="${p.slug}" tabindex="0">
      <td>${lcLink(p)} ${diffTag(p.difficulty)}</td>
      <td class="small muted">${esc(p.topic)}</td>
      <td>${meter(p.info.score)}</td>
      <td class="small muted">${lastSolve(p.info)}</td>
      <td class="small${p.info.isDue ? "" : " muted"}">${dueText(p.info)}</td>
      <td><button class="btn sm quiet" data-act="log" data-slug="${p.slug}">Log</button></td>
    </tr>`).join("")}</tbody>
  </table></div>`;
}

// ---------- problems tab ----------

let filter = { q: "", show: "all" };

const FILTERS = { all: "All", done: "Completed", todo: "Not yet" };

function renderProblems() {
  const el = $("#tab-problems");
  if (!el.querySelector("#plist")) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Problems</h1><p id="done-count"></p></div>
        <div class="seg" role="group" aria-label="Show">${Object.entries(FILTERS).map(([key, label]) =>
          `<button data-act="filter" data-show="${key}">${label}</button>`).join("")}</div>
      </div>
      <div id="plist"></div>`;
  }
  el.querySelectorAll("[data-show]").forEach((b) => {
    b.classList.toggle("on", b.dataset.show === filter.show);
    b.setAttribute("aria-pressed", b.dataset.show === filter.show);
  });
  $("#done-count").textContent = `${Object.keys(store.problems).length} of 150 completed`;

  const now = Date.now();
  const starts = rotationStarts();
  $("#plist").innerHTML = TOPICS.map((topic) => {
    const all = NEETCODE_150[topic].map(([slug]) => PROBLEMS[slug]);
    const doneHere = all.filter((p) => attemptsOf(p.slug).length);
    const avg = doneHere.length ? doneHere.reduce((s, p) => s + infoFor(p.slug, now, starts).score, 0) / doneHere.length : null;
    const visible = all.filter((p) => {
      const isDone = attemptsOf(p.slug).length > 0;
      if (filter.show === "done" && !isDone) return false;
      if (filter.show === "todo" && isDone) return false;
      return !filter.q || label(p).toLowerCase().includes(filter.q);
    });
    if (!visible.length) return "";
    return `<div class="topic">
      <div class="topic-head"><h2>${esc(topic)}</h2>
        <span>${avg !== null ? meter(avg) : ""}<span class="small muted num">${doneHere.length}/${all.length}</span></span></div>
      <div class="panel">${visible.map((p) => problemRow(p, now, starts)).join("")}</div>
    </div>`;
  }).join("") || `<div class="panel empty"><h2>No matches</h2><p>Try a different search or filter.</p></div>`;
}

const openHistory = new Set();

function problemRow(p, now, starts) {
  const attempts = attemptsOf(p.slug);
  if (!attempts.length) {
    return `<div class="prob todo"><span class="check"></span>
      <span class="name">${lcLink(p)}</span>${diffTag(p.difficulty)}
      <span class="actions"><button class="btn sm quiet" data-act="complete" data-slug="${p.slug}">Mark completed</button></span></div>`;
  }
  const i = infoFor(p.slug, now, starts);
  const open = openHistory.has(p.slug);
  return `<div class="prob"><span class="check">${icon(ICONS.check)}</span>
    <span class="name">${lcLink(p)}</span>${diffTag(p.difficulty)}
    ${meter(i.score)}
    <span class="small${i.isDue ? "" : " muted"}">${dueText(i)}</span>
    <span class="actions">
      <button class="btn sm quiet" data-act="log" data-slug="${p.slug}">Log review</button>
      <button class="btn sm quiet" data-act="history" data-slug="${p.slug}" aria-expanded="${open}">History (${attempts.length})${icon(ICONS.chevron, "chev")}</button>
    </span>
    ${open ? historyTable(p) : ""}
  </div>`;
}

function historyTable(p) {
  const rows = attemptsOf(p.slug)
    .map((a, idx) => ({ a, idx }))
    .sort((x, y) => new Date(y.a.date) - new Date(x.a.date))
    .map(({ a, idx }) => `<tr><td class="num">${fmtDate(a.date)}</td><td class="num">${a.minutes} min</td>
        <td>${grade(gradeAttempt(a.minutes, a.solved, p.difficulty, store.settings))}</td>
        <td class="muted">${esc(a.note || "")}</td>
        <td><button class="btn sm quiet danger" data-act="del-attempt" data-slug="${p.slug}" data-idx="${idx}" aria-label="Delete entry" title="Delete entry">×</button></td></tr>`).join("");
  return `<div class="history"><table>${rows}</table>
    <button class="btn sm quiet danger" data-act="remove" data-slug="${p.slug}">Remove from rotation</button></div>`;
}

// ---------- summary tab ----------

function summaryStats(now = Date.now()) {
  const items = rotation(now);
  const sum = items.reduce((s, p) => s + p.info.score, 0);
  const allAttempts = items.flatMap((p) => attemptsOf(p.slug).map((a) => ({ ...a, p })));
  const byTopic = TOPICS.map((topic) => {
    const here = items.filter((p) => p.topic === topic);
    return {
      topic,
      total: NEETCODE_150[topic].length,
      done: here.length,
      avg: here.length ? here.reduce((s, p) => s + p.info.score, 0) / here.length : null,
      coverage: here.reduce((s, p) => s + p.info.score, 0) / NEETCODE_150[topic].length,
    };
  });
  const byDiff = ["Easy", "Medium", "Hard"].map((d) => {
    const here = items.filter((p) => p.difficulty === d);
    return { difficulty: d, done: here.length, avg: here.length ? here.reduce((s, p) => s + p.info.score, 0) / here.length : null };
  });
  return {
    items,
    completed: items.length,
    avgScore: items.length ? sum / items.length : 0,
    readiness: sum / 150,
    due: items.filter((p) => p.info.isDue).length,
    struggling: items.filter((p) => p.info.score < 0.7 || p.info.lastGrade === "failed").length,
    reviews7d: allAttempts.filter((a) => now - new Date(a.date) < 7 * DAY_MS).length,
    totalAttempts: allAttempts.length,
    allAttempts,
    byTopic,
    byDiff,
  };
}

function renderSummary() {
  const el = $("#tab-summary");
  const s = summaryStats();
  const weakest = [...s.items].sort((a, b) => a.info.score - b.info.score).slice(0, 8);

  // Reviews per day over the last 30 days.
  const days = Array.from({ length: 30 }, () => 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const a of s.allAttempts) {
    const d = new Date(a.date); d.setHours(0, 0, 0, 0);
    const idx = 29 - Math.round((today - d) / DAY_MS);
    if (idx >= 0 && idx < 30) days[idx]++;
  }
  const maxDay = Math.max(1, ...days);
  const solves30 = plural(days.reduce((a, b) => a + b, 0), "solve");

  const scores = Object.fromEntries(s.items.map((p) => [p.slug, p.info.score]));
  const stat = (name, value, sub) => `<div class="stat"><div>${name}</div><b>${value}</b><small>${sub}</small></div>`;
  const cell = ([slug]) => (slug in scores
    ? `<span class="cell ${scoreTone(scores[slug])}" style="--v:${scores[slug]}" data-tip="${esc(label(PROBLEMS[slug]))}: ${pct(scores[slug])}"></span>`
    : `<span class="cell none" data-tip="${esc(label(PROBLEMS[slug]))}: not done yet"></span>`);
  const avgText = (avg) => (avg === null ? `<span class="muted">—</span>` : `<b>${pct(avg)}</b>`);

  el.innerHTML = `
    <div class="page-head"><h1>Summary</h1></div>
    <div class="panel stats">
      ${stat("Understanding", s.completed ? pct(s.avgScore) : "—", "average of what you've done")}
      ${stat("Readiness", pct(s.readiness), "across all 150")}
      ${stat("Completed", s.completed, "of 150 problems")}
      ${stat("Due", s.due, "for review now")}
      ${stat("Struggling", s.struggling, "under 70% or last failed")}
      ${stat("Solves", s.reviews7d, "in the last 7 days")}
    </div>
    <p class="note">Understanding is the estimated chance you'd solve a problem cleanly right now. It drops over time, more slowly the more problems are in rotation, and rebounds when you review. Readiness counts problems you haven't done as 0%.</p>

    <div class="cols">
      <div class="panel pad">
        <h2>By topic</h2>
        ${s.byTopic.map((t) => `<div class="trow"><span>${esc(t.topic)}</span>
          <span class="strip" role="img" aria-label="${t.done} of ${t.total} done${t.avg === null ? "" : `, average ${pct(t.avg)}`}">${NEETCODE_150[t.topic].map(cell).join("")}</span>
          <span class="small muted">${t.done}/${t.total}</span>${avgText(t.avg)}</div>`).join("")}
        <div class="legend"><span>One bar per problem:</span><span class="grade t-good">85% and up</span><span class="grade t-ok">70–84%</span><span class="grade t-bad">under 70%</span><span class="grade none">not done</span></div>
      </div>
      <div class="stack">
        <div class="panel pad">
          <h2>By difficulty</h2>
          ${s.byDiff.map((d) => `<div class="drow ${d.avg === null ? "" : scoreTone(d.avg)}">${diffTag(d.difficulty)}${track(d.avg ?? 0)}
            <span class="small muted">${d.done}</span>${avgText(d.avg)}</div>`).join("")}
        </div>
        <div class="panel pad">
          <h2>Last 30 days <span class="small muted">${solves30}</span></h2>
          <div class="activity" role="img" aria-label="${solves30} in the last 30 days">${days.map((n, i) =>
            `<i style="--v:${n / maxDay}" data-tip="${plural(n, "solve")}, ${ago(29 - i)}"></i>`).join("")}</div>
          <div class="ends"><span>30 days ago</span><span>Today</span></div>
        </div>
        <div class="panel pad">
          <h2>AI report</h2>
          <p class="small muted">Your stats, every problem's history and a ready-made prompt, as Markdown. Paste it into Claude or another AI tool.</p>
          <div class="actions">
            <button class="btn" data-act="copy-ai">Copy report</button>
            <button class="btn quiet" data-act="download-ai">Download .md</button>
          </div>
        </div>
      </div>
    </div>

    ${weakest.length ? `<div class="section"><h2>Weakest problems</h2>${problemTable(weakest)}</div>` : ""}`;
}

// ---------- settings tab ----------

function renderSettings() {
  const el = $("#tab-settings");
  const { slowMinutes, sessionSize } = store.settings;
  const field = (label, key, value, max = "") => `<label>${label}<input type="number" min="1"${max} data-set="${key}" value="${value}"></label>`;
  el.innerHTML = `
    <div class="page-head"><h1>Settings</h1></div>
    <div class="panel">
      <div class="set">
        <div><h2>Reviews</h2><p class="small muted">A correct solve over the time limit counts as slow. Changing a limit regrades your whole history.</p></div>
        <div class="fields">
          ${field("Easy limit (min)", "Easy", slowMinutes.Easy)}
          ${field("Medium limit (min)", "Medium", slowMinutes.Medium)}
          ${field("Hard limit (min)", "Hard", slowMinutes.Hard)}
          ${field("Session size", "sessionSize", sessionSize, ' max="20"')}
        </div>
      </div>
      <div class="set">
        <div><h2>Progress file</h2><p class="small muted">Put the file in your repo and commit it.</p></div>
        <div id="file-card">${fileCard()}</div>
      </div>
      <div class="set">
        <div><h2>Backup</h2><p class="small muted">A lossless copy of everything. Importing merges it with what's already here.</p></div>
        <div class="actions">
          <button class="btn" data-act="export">Export backup (.json)</button>
          <button class="btn" data-act="import">Import .json</button>
        </div>
      </div>
      <div class="set">
        <div><h2>Erase all data</h2><p class="small muted">Removes every problem and solve from this browser and the connected file.</p></div>
        <div class="actions"><button class="btn danger" data-act="reset">Erase all data</button></div>
      </div>
    </div>`;

  el.querySelectorAll("[data-set]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const v = Math.max(1, parseInt(inp.value, 10) || 1);
      if (inp.dataset.set === "sessionSize") store.settings.sessionSize = v;
      else store.settings.slowMinutes[inp.dataset.set] = v;
      inp.value = v;
      save();
      toast("Settings saved, history regraded");
      // Not render(): rebuilding the form would drop focus from the field you tabbed to.
      renderChrome();
    })
  );
}

// ---------- export ----------

function exportPayload() {
  const s = summaryStats();
  return {
    app: "neetcode-150-review",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: store.settings,
    summary: {
      completed: s.completed,
      averageUnderstanding: +s.avgScore.toFixed(3),
      readinessAll150: +s.readiness.toFixed(3),
      due: s.due,
      struggling: s.struggling,
      totalSolves: s.totalAttempts,
      byTopic: s.byTopic.map((t) => ({ ...t, avg: t.avg === null ? null : +t.avg.toFixed(3), coverage: +t.coverage.toFixed(3) })),
      byDifficulty: s.byDiff.map((d) => ({ ...d, avg: d.avg === null ? null : +d.avg.toFixed(3) })),
    },
    problems: s.items.map((p) => ({
      slug: p.slug, title: p.title, topic: p.topic, difficulty: p.difficulty,
      understanding: +p.info.score.toFixed(3),
      stabilityDays: +p.info.stability.toFixed(2),
      nextDue: new Date(p.info.dueAt).toISOString(),
      attempts: attemptsOf(p.slug).map((a) => ({ ...a, grade: gradeAttempt(a.minutes, a.solved, p.difficulty, store.settings) })),
    })),
  };
}

function aiReport() {
  const x = exportPayload();
  const s = x.summary;
  const lines = [];
  lines.push(`# NeetCode 150 progress report (${x.exportedAt.slice(0, 10)})`, "");
  lines.push(
    "I'm working through NeetCode 150 and reviewing solved problems with spaced repetition.",
    "Please analyze my progress: identify weak patterns/topics, problems I keep struggling with, what to focus on next,",
    "and anything notable in my solve times or notes. Suggest a concrete plan for the next 2 weeks.",
    ""
  );
  lines.push("## How to read this", "");
  lines.push(
    `- **Understanding** = model-estimated probability I'd solve it cleanly right now (decays over time, more slowly the more problems are in rotation, rises with successful reviews).`,
    `- **Grades**: clean = solved within time limit; slow = solved but over the limit (Easy ${x.settings.slowMinutes.Easy} / Medium ${x.settings.slowMinutes.Medium} / Hard ${x.settings.slowMinutes.Hard} min); failed = couldn't solve without help.`,
    ""
  );
  lines.push("## Overview", "");
  lines.push(
    `- Completed: ${s.completed}/150`,
    `- Average understanding (completed): ${pct(s.averageUnderstanding)}`,
    `- Readiness across all 150 (unsolved = 0): ${pct(s.readinessAll150)}`,
    `- Due for review: ${s.due} · Struggling: ${s.struggling} · Total solves logged: ${s.totalSolves}`,
    ""
  );
  lines.push("## By topic", "", "| Topic | Done | Avg understanding |", "|---|---|---|");
  for (const t of s.byTopic) lines.push(`| ${t.topic} | ${t.done}/${t.total} | ${t.avg === null ? "—" : pct(t.avg)} |`);
  lines.push("", "## By difficulty", "", "| Difficulty | Done | Avg understanding |", "|---|---|---|");
  for (const d of s.byDifficulty) lines.push(`| ${d.difficulty} | ${d.done} | ${d.avg === null ? "—" : pct(d.avg)} |`);
  lines.push("", "## Problems (weakest first)", "");
  lines.push("| Problem | Topic | Diff | Understanding | Solves | Grades (oldest→newest) | Minutes | Notes |", "|---|---|---|---|---|---|---|---|");
  const cell = (str) => String(str).replace(/\|/g, "\\|").replace(/\n/g, " ");
  for (const p of [...x.problems].sort((a, b) => a.understanding - b.understanding)) {
    const at = [...p.attempts].sort((a, b) => new Date(a.date) - new Date(b.date));
    lines.push(`| ${cell(p.title)} | ${p.topic} | ${p.difficulty[0]} | ${pct(p.understanding)} | ${at.length} | ${at.map((a) => a.grade).join(", ")} | ${at.map((a) => a.minutes).join(", ")} | ${cell(at.map((a) => a.note).filter(Boolean).join(" / "))} |`);
  }
  const notDone = TOPICS.flatMap((t) => NEETCODE_150[t].filter(([slug]) => !attemptsOf(slug).length).map(([, title]) => title));
  lines.push("", `## Not yet attempted (${notDone.length})`, "", notDone.join(", ") || "None 🎉", "");
  return lines.join("\n");
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

// Merge another copy of the history into the store: union of attempts minus the
// union of deletions. Order doesn't matter, so merging the same file twice is a no-op.
function importData(json) {
  // Accept an export payload ({problems: [{slug, attempts}]}) or progress.json / raw store ({problems: {slug: {attempts}}}).
  const list = Array.isArray(json.problems)
    ? json.problems.map((p) => [p.slug, p.attempts])
    : Object.entries(json.problems ?? {}).map(([slug, v]) => [slug, v.attempts]);
  const dead = new Set([...store.deleted, ...(Array.isArray(json.deleted) ? json.deleted : [])]);
  store.deleted = [...dead];
  for (const [slug, p] of Object.entries(store.problems)) {
    p.attempts = p.attempts.filter((a) => !dead.has(attemptKey(slug, a.date)));
    if (!p.attempts.length) delete store.problems[slug];
  }
  let added = 0;
  for (const [slug, attempts] of list) {
    if (!PROBLEMS[slug] || !Array.isArray(attempts)) continue;
    const mine = (store.problems[slug] ??= { attempts: [] }).attempts;
    const seen = new Set(mine.map((a) => new Date(a.date).getTime()));
    for (const a of attempts) {
      const t = new Date(a.date).getTime();
      if (isNaN(t) || seen.has(t) || dead.has(attemptKey(slug, t))) continue;
      mine.push({ date: new Date(t).toISOString(), minutes: +a.minutes || 1, solved: !!a.solved, ...(a.note ? { note: String(a.note) } : {}) });
      seen.add(t);
      added++;
    }
    if (!mine.length) delete store.problems[slug];
  }
  if (json.settings?.slowMinutes) store.settings = { ...store.settings, ...json.settings };
  save();
  return added;
}

// ---------- problem sheet ----------

let sheetSlug = null;

function openSheet(slug) {
  sheetSlug = slug;
  renderSheet();
  $("#sheet").showModal();
}

function renderSheet() {
  // Deleting its last entry takes a problem out of the rotation, leaving nothing to show.
  if (!attemptsOf(sheetSlug).length) return $("#sheet").close();
  const p = { ...PROBLEMS[sheetSlug], info: infoFor(sheetSlug) };
  $("#sheet-body").innerHTML = `
    <button class="btn sm quiet close" data-act="close-sheet" aria-label="Close" title="Close">${icon(ICONS.close)}</button>
    <h2 id="sheet-title">${esc(label(p))}</h2>
    <div class="meta">${diffTag(p.difficulty)}<span>${esc(p.topic)}</span></div>
    ${hero(p)}
    ${facts(p.info)}
    <div class="actions">${isTiming(p) ? stopButtons(p) : startButtons(p, "primary")}
      <a class="btn quiet" href="${lcUrl(p)}" target="_blank" rel="noopener" aria-label="Open on LeetCode">LeetCode${icon(ICONS.external)}</a></div>
    ${decayCurve(p.info)}
    <h3>Past attempts</h3>
    ${historyTable(p)}`;
}

$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
// The row may have been redrawn while the sheet was open, so hand focus back explicitly.
$("#sheet").addEventListener("close", () => {
  $(`#tab-${activeTab} tr[data-slug="${sheetSlug}"]`)?.focus({ preventScroll: true });
});

// ---------- log dialog ----------

let logCtx = null;

function openLog(slug, minutes) {
  const p = PROBLEMS[slug];
  const first = !attemptsOf(slug).length;
  logCtx = { slug, solved: true };
  $("#log-title").textContent = (first ? "Mark completed: " : "Log review: ") + label(p);
  $("#log-sub").textContent = first
    ? "This first solve adds the problem to your review rotation."
    : `${p.difficulty} · counts as slow above ${store.settings.slowMinutes[p.difficulty]} min`;
  $("#log-min").value = minutes ?? "";
  $("#log-date").value = fmtDate(new Date()).replace(" ", "T");
  $("#log-note").value = "";
  setSolved(true);
  $("#log").showModal();
  $("#log-min").focus();
}

function setSolved(v) {
  logCtx.solved = v;
  document.querySelectorAll("[data-solved]").forEach((b) => {
    const on = (b.dataset.solved === "1") === v;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
  });
  updateGradePreview();
}

function updateGradePreview() {
  if (!logCtx) return;
  const m = parseInt($("#log-min").value, 10);
  const p = PROBLEMS[logCtx.slug];
  const g = gradeAttempt(m, logCtx.solved, p.difficulty, store.settings);
  const effect = { clean: "the review interval grows", slow: "it comes back sooner than a clean solve", failed: "it comes back soon" }[g];
  $("#log-grade").innerHTML = m || g === "failed"
    ? `<span class="grade ${GRADE_TONE[g]}">Counts as</span> <strong>${g}</strong>: ${effect}.` : "";
}

document.querySelectorAll("[data-solved]").forEach((b) => b.addEventListener("click", () => setSolved(b.dataset.solved === "1")));
$("#log-min").addEventListener("input", updateGradePreview);
$("#log-cancel").addEventListener("click", () => $("#log").close());

$("#log-form").addEventListener("submit", (e) => {
  const minutes = parseInt($("#log-min").value, 10);
  const date = new Date($("#log-date").value);
  if (!minutes || minutes < 1) { e.preventDefault(); return; }
  if (isNaN(date)) { e.preventDefault(); toast("Pick a date and time"); return; }
  const note = $("#log-note").value.trim();
  (store.problems[logCtx.slug] ??= { attempts: [] }).attempts.push({
    date: date.toISOString(), minutes, solved: logCtx.solved, ...(note ? { note } : {}),
  });
  if (timer?.slug === logCtx.slug) setTimer(null);
  skipped.delete(logCtx.slug);
  save();
  const info = infoFor(logCtx.slug);
  toast(`${PROBLEMS[logCtx.slug].title}: next review ${dueText(info).replace("due ", "")}`);
  render();
});

// ---------- actions ----------

document.addEventListener("click", async (e) => {
  // A link inside a clickable row is only a link.
  const b = e.target.closest("a, [data-act]");
  if (!b?.dataset.act) return;
  const slug = b.dataset.slug;
  switch (b.dataset.act) {
    case "fab-review": {
      const items = rotation();
      if (!items.length) return showTab("problems");
      const pool = sessionPool(items).filter((i) => !skipped.has(i.slug));
      if (!timer && pool.length) setTimer({ slug: pickSession(pool, 1)[0].slug, start: Date.now() });
      showTab("review");
      break;
    }
    case "open":
      openSheet(slug);
      break;
    case "close-sheet":
      $("#sheet").close();
      break;
    case "complete":
    case "log":
      openLog(slug);
      break;
    case "start":
      if (timer && timer.slug !== slug && !confirm(`Stop the timer for ${PROBLEMS[timer.slug].title}?`)) return;
      setTimer({ slug, start: Date.now() });
      render();
      break;
    case "stop":
      openLog(slug, Math.max(1, Math.round((Date.now() - timer.start) / 60000)));
      break;
    case "cancel-timer":
      setTimer(null);
      render();
      break;
    case "skip":
      skipped.add(slug);
      render();
      break;
    case "unskip":
      skipped.clear();
      render();
      break;
    case "filter":
      filter.show = b.dataset.show;
      renderProblems();
      break;
    case "history":
      openHistory.has(slug) ? openHistory.delete(slug) : openHistory.add(slug);
      render();
      break;
    case "del-attempt": {
      const list = attemptsOf(slug);
      if (!confirm("Delete this entry?")) return;
      tombstone(slug, list.splice(+b.dataset.idx, 1));
      if (!list.length) delete store.problems[slug];
      save();
      render();
      break;
    }
    case "remove":
      if (!confirm(`Remove ${PROBLEMS[slug].title} and all its history from your rotation?`)) return;
      tombstone(slug, attemptsOf(slug));
      delete store.problems[slug];
      openHistory.delete(slug);
      save();
      render();
      break;
    case "copy-ai":
      try {
        await navigator.clipboard.writeText(aiReport());
        toast("AI report copied to clipboard");
      } catch {
        download(`neetcode-report-${stamp()}.md`, aiReport(), "text/markdown");
        toast("Clipboard blocked: downloaded instead");
      }
      break;
    case "download-ai":
      download(`neetcode-report-${stamp()}.md`, aiReport(), "text/markdown");
      break;
    case "export":
      download(`neetcode-backup-${stamp()}.json`, JSON.stringify(exportPayload(), null, 2), "application/json");
      store.lastExport = Date.now();
      save();
      render();
      break;
    case "import":
      $("#import-file").click();
      break;
    case "reset":
      if (!confirm(`Erase ALL progress?${fileSync.status === "on" ? ` This also empties ${fileSync.name} (git still has old commits).` : " Export a backup first if you might want it."}`)) return;
      {
        const old = store;
        store = emptyStore();
        store.deleted = old.deleted;
        for (const [s, p] of Object.entries(old.problems)) tombstone(s, p.attempts);
      }
      setTimer(null);
      save();
      render();
      break;
    case "file-create":
    case "file-open":
      connectFile(b.dataset.act === "file-create");
      break;
    case "file-reconnect":
      reconnectFile();
      break;
    case "file-disconnect":
      disconnectFile();
      break;
    case "download-file":
      download("progress.json", fileText(), "application/json");
      store.lastExport = Date.now();
      save();
      render();
      break;
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !e.target.matches("tr[data-act]")) return;
  e.preventDefault(); // otherwise the same key press lands on the sheet's close button
  e.target.click();
});

// ---------- tooltip ----------

document.addEventListener("pointerover", (e) => {
  const target = e.target.closest("[data-tip]");
  const tip = $("#tip");
  tip.hidden = !target;
  if (!target) return;
  topLayer().append(tip);
  tip.textContent = target.dataset.tip;
  const r = target.getBoundingClientRect();
  const left = r.left + r.width / 2 - tip.offsetWidth / 2;
  tip.style.left = Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = r.top - tip.offsetHeight - 6 + "px";
});
document.addEventListener("scroll", () => { $("#tip").hidden = true; }, { passive: true, capture: true });

// ---------- progress file ----------
// Mirrors the store into a progress.json you pick (File System Access API: Chrome, Edge),
// so history survives clearing browser data and can be committed to git. The file
// holds only the raw log in a stable order — no derived scores — to keep diffs small.

const fileSync = { supported: "showOpenFilePicker" in window, handle: null, status: "off", name: "progress.json", lastWrite: null };

function fileText() {
  const problems = {};
  for (const slug of Object.keys(store.problems).sort()) {
    problems[slug] = { attempts: [...store.problems[slug].attempts].sort((a, b) => new Date(a.date) - new Date(b.date)) };
  }
  const data = { app: "neetcode-150-review", version: 1, settings: store.settings, problems, deleted: [...new Set(store.deleted)].sort() };
  return JSON.stringify(data, null, 2) + "\n";
}

function fileCard() {
  if (!fileSync.supported) {
    return `<p class="small muted">This browser can't save to files directly (use Chrome or Edge for that).
      Download <strong>progress.json</strong> into this folder and commit it; use <em>Import .json</em> to load it back.</p>
      <div class="actions"><button class="btn" data-act="download-file">Download progress.json</button></div>`;
  }
  const status = {
    on: `Saving to <strong>${esc(fileSync.name)}</strong>${fileSync.lastWrite ? ` · last saved ${fmtDate(fileSync.lastWrite).slice(11)}` : ""}. Commit it whenever you like.`,
    "needs-permission": `Connected to <strong>${esc(fileSync.name)}</strong>, but the browser needs your OK to keep writing to it.`,
    error: `Couldn't read <strong>${esc(fileSync.name)}</strong>; it was left untouched.`,
    off: "Not connected. Your history is only in this browser.",
  }[fileSync.status];
  return `<p class="small">${status}</p>
    <div class="actions">
      ${fileSync.status === "needs-permission" ? `<button class="btn" data-act="file-reconnect">Reconnect</button>` : ""}
      ${fileSync.status === "off" ? `<button class="btn" data-act="file-create">Create progress.json</button>` : ""}
      <button class="btn" data-act="file-open">${fileSync.status === "off" ? "Open existing…" : "Switch file…"}</button>
      ${fileSync.handle ? `<button class="btn quiet" data-act="file-disconnect">Disconnect</button>` : ""}
    </div>
    <p class="small muted">Connecting merges the file with this browser's history, so nothing is lost either way.</p>`;
}

// Tiny IndexedDB key-value store: file handles can't go in localStorage.
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("nc150", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction("kv").objectStore("kv").get(key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function idbSet(key, value) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction("kv", "readwrite");
    value === undefined ? tx.objectStore("kv").delete(key) : tx.objectStore("kv").put(value, key);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}

async function connectFile(create) {
  const types = [{ description: "Progress file", accept: { "application/json": [".json"] } }];
  try {
    const handle = create
      ? await showSaveFilePicker({ suggestedName: "progress.json", types })
      : (await showOpenFilePicker({ types }))[0];
    await idbSet("file", handle).catch(() => {});
    await attachFile(handle);
  } catch (e) {
    if (e.name !== "AbortError") { console.error(e); toast("Couldn't open that file"); }
  }
}

// Read the file, merge it with local history, then write the merged result back.
async function attachFile(handle) {
  fileSync.handle = handle;
  fileSync.name = handle.name;
  let text;
  try {
    text = await (await handle.getFile()).text();
    if (text.trim()) {
      const json = JSON.parse(text);
      if (typeof json.problems !== "object") throw new Error("not a progress file");
      importData(json);
    }
  } catch (e) {
    // Never overwrite a file we couldn't understand.
    console.error(e);
    fileSync.status = "error";
    render();
    return;
  }
  fileSync.status = "on";
  save();
  render();
}

async function reconnectFile() {
  try {
    if ((await fileSync.handle.requestPermission({ mode: "readwrite" })) === "granted") await attachFile(fileSync.handle);
  } catch (e) {
    console.error(e);
    toast("Couldn't reconnect. Try Open existing…");
  }
}

async function disconnectFile() {
  clearTimeout(fileWriteTimer);
  Object.assign(fileSync, { handle: null, status: "off", name: "progress.json", lastWrite: null });
  await idbSet("file", undefined).catch(() => {});
  render();
}

let fileWriteTimer;
function scheduleFileWrite() {
  if (fileSync.status !== "on") return;
  clearTimeout(fileWriteTimer);
  fileWriteTimer = setTimeout(writeFile, 400);
}

async function writeFile() {
  try {
    const w = await fileSync.handle.createWritable();
    await w.write(fileText());
    await w.close();
    fileSync.lastWrite = Date.now();
    if (activeTab === "settings") $("#file-card").innerHTML = fileCard();
  } catch (e) {
    console.error(e);
    fileSync.status = "needs-permission";
    render();
  }
}

// On startup: reattach the remembered file (silently if permission persists), or, when
// served over http (e.g. GitHub Pages), merge in the committed progress.json read-only.
async function restoreFile() {
  if (fileSync.supported) {
    const handle = await idbGet("file").catch(() => null);
    if (handle) {
      fileSync.handle = handle;
      fileSync.name = handle.name;
      if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return attachFile(handle);
      fileSync.status = "needs-permission";
      return render();
    }
  }
  if (location.protocol.startsWith("http")) {
    try {
      const r = await fetch("progress.json", { cache: "no-store" });
      if (r.ok && importData(await r.json())) render();
    } catch {}
  }
}

$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const n = importData(JSON.parse(await file.text()));
    toast(`Imported ${n} new solve${n === 1 ? "" : "s"}`);
    render();
  } catch (err) {
    toast("That file couldn't be read as a backup");
  }
  e.target.value = "";
});

render();
restoreFile();
