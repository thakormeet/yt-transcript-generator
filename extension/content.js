/*
 * YouTube Transcript Generator — Chrome extension (Manifest V3)
 *
 * How it works
 * ------------
 * YouTube no longer lets outside code call its caption endpoints directly
 * (requests need a security token only the page itself can make). So instead
 * of calling the API, we let YouTube do the work:
 *
 *   1. A small hook watches YouTube's own network responses for transcript
 *      data (get_panel / get_transcript) and caches it per video.
 *   2. When you click "Transcript", we open YouTube's built-in transcript
 *      panel (the same as clicking "Show transcript" under the description),
 *      wait for the data, and read it — from the cached response or, as a
 *      fallback, straight from the page.
 *   3. Our own panel then shows the lines, lets you search, jump to a moment,
 *      copy, or download as TXT / Markdown / SRT.
 *
 * The script runs in the page's "MAIN" world so it can see YouTube's own
 * fetch calls. YouTube enforces Trusted Types, so all UI is built with
 * createElement / textContent — never innerHTML.
 */
(() => {
  "use strict";
  if (window.__ytTranscriptExt) return;
  window.__ytTranscriptExt = true;

  /** videoId -> [{start, text}] captured from YouTube's own responses */
  const cache = new Map();
  // First line of the transcript left on the page by the *previous* video.
  // YouTube is a single-page app, so old panel contents can linger briefly.
  let staleFirstLine = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const currentVideoId = () =>
    location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;

  // ------------------------------------------------------------ parsing
  function tsToSeconds(ts) {
    const parts = String(ts).trim().split(":").map(Number);
    if (!parts.length || parts.some((n) => Number.isNaN(n))) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  function walk(obj, fn) {
    if (obj && typeof obj === "object") {
      fn(obj);
      for (const v of Object.values(obj)) walk(v, fn);
    }
  }

  function tidy(segs) {
    const out = [];
    for (const s of segs) {
      const text = String(s.text || "").replace(/\s+/g, " ").trim();
      if (!text || s.start == null || Number.isNaN(s.start)) continue;
      const prev = out[out.length - 1];
      if (prev && prev.start === s.start && prev.text === text) continue; // duplicate
      out.push({ start: s.start, text });
    }
    return out;
  }

  /** Pull segments out of any YouTube JSON response (new and old layouts). */
  function segmentsFromJSON(json) {
    const segs = [];
    walk(json, (o) => {
      if (o.transcriptSegmentViewModel) {
        // 2026 layout: "In this video" panel
        const r = o.transcriptSegmentViewModel;
        segs.push({ start: tsToSeconds(r.timestamp), text: r.simpleText });
      } else if (o.transcriptSegmentRenderer) {
        // older layout
        const r = o.transcriptSegmentRenderer;
        const text = r.snippet?.simpleText ?? (r.snippet?.runs || []).map((x) => x.text).join("");
        segs.push({ start: Number(r.startMs) / 1000, text });
      }
    });
    return tidy(segs);
  }

  /** Fallback: read the transcript YouTube has drawn on the page. */
  function segmentsFromDOM() {
    const segs = [];
    // New layout
    document.querySelectorAll("transcript-segment-view-model").forEach((el) => {
      const tsEl = el.querySelector('[class*="Timestamp"]');
      const ts = tsEl ? tsEl.textContent.trim() : "";
      // text = everything except the timestamp and its screen-reader label
      const clone = el.cloneNode(true);
      clone.querySelectorAll('[class*="Timestamp"], [class*="A11y"], [class*="a11y"]').forEach((n) => n.remove());
      segs.push({ start: tsToSeconds(ts), text: clone.textContent });
    });
    // Old layout
    document.querySelectorAll("ytd-transcript-segment-renderer").forEach((el) => {
      const ts = el.querySelector(".segment-timestamp")?.textContent || "";
      const text = el.querySelector(".segment-text")?.textContent || "";
      segs.push({ start: tsToSeconds(ts), text });
    });
    return tidy(segs);
  }

  // ------------------------------------------------- network hook (MAIN world)
  const TARGET = /\/youtubei\/v1\/(get_panel|get_transcript)/;

  function handleResponseText(text) {
    try {
      const segs = segmentsFromJSON(JSON.parse(text));
      const id = currentVideoId();
      if (segs.length && id) cache.set(id, segs);
    } catch (_) { /* not JSON / not ours */ }
  }

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (TARGET.test(url)) p.then((r) => r.clone().text()).then(handleResponseText).catch(() => {});
    } catch (_) {}
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (TARGET.test(String(url))) {
      this.addEventListener("load", () => {
        try { handleResponseText(this.responseText); } catch (_) {}
      });
    }
    return origOpen.apply(this, arguments);
  };

  // ------------------------------------------- open YouTube's transcript panel
  function findShowTranscriptButton() {
    const inDescription = document.querySelector("ytd-video-description-transcript-section-renderer button");
    if (inDescription) return inDescription;
    return [...document.querySelectorAll("ytd-watch-metadata button, #description button")]
      .find((b) => !b.closest(".ytt-root") &&
        /transcript/i.test(b.getAttribute("aria-label") || b.textContent || ""));
  }

  /** Close YouTube's own transcript panel so only ours shows. It can open a
   *  moment after its data arrives, so try a few times. */
  function closeYouTubePanel() {
    const tryClose = () => {
      document
        .querySelectorAll('ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]')
        .forEach((panel) => {
          const isTranscript =
            /transcript|timeline/i.test(panel.getAttribute("target-id") || "") ||
            panel.querySelector("transcript-segment-view-model, ytd-transcript-segment-renderer");
          if (!isTranscript) return; // never close comments, chapters, etc.
          panel.querySelector('#visibility-button button, button[aria-label^="Close"]')?.click();
        });
    };
    tryClose();
    setTimeout(tryClose, 700);
    setTimeout(tryClose, 1600);
  }

  async function loadTranscript(id) {
    if (cache.has(id)) return cache.get(id);
    const fresh = (segs) => segs.length && segs[0].text !== staleFirstLine;
    const already = segmentsFromDOM(); // you may have opened YouTube's transcript yourself
    if (fresh(already)) return already;

    let btn = findShowTranscriptButton();
    if (!btn) {
      // the button lives inside the collapsed description on some layouts
      document.querySelector("ytd-text-inline-expander #expand, tp-yt-paper-button#expand")?.click();
      await sleep(500);
      btn = findShowTranscriptButton();
    }
    if (!btn) throw new Error("This video has no transcript (captions may be turned off).");
    btn.click();

    for (let i = 0; i < 40; i++) { // up to ~12 s
      await sleep(300);
      if (currentVideoId() !== id) throw new Error("You switched videos — try again.");
      if (cache.has(id)) { closeYouTubePanel(); return cache.get(id); }
      if (fresh(segmentsFromDOM())) {
        await sleep(400); // let it finish rendering
        const full = segmentsFromDOM();
        closeYouTubePanel();
        return full;
      }
    }
    throw new Error("YouTube didn't return a transcript. Reload the page and try again.");
  }

  // ------------------------------------------------------------ formatting
  function fmtTime(sec) {
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function srtTime(sec) {
    const ms = Math.round(sec * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000), r = ms % 1000;
    const p = (n, w = 2) => String(n).padStart(w, "0");
    return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
  }

  /** Merge lines into ~60-second paragraphs (same as the Python CLI). */
  function paragraphs(segs, chunk = 60) {
    const out = [];
    let buf = [], start = null;
    for (const s of segs) {
      if (start !== null && s.start - start >= chunk) {
        out.push({ start, text: buf.join(" ") });
        buf = []; start = null;
      }
      if (start === null) start = s.start;
      buf.push(s.text);
    }
    if (buf.length) out.push({ start, text: buf.join(" ") });
    return out;
  }

  const videoTitle = () => document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/, "") || "transcript";
  const videoUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

  function toText(segs, timestamps) {
    if (timestamps) return segs.map((s) => `[${fmtTime(s.start)}] ${s.text}`).join("\n") + "\n";
    return paragraphs(segs).map((p) => p.text).join("\n\n") + "\n";
  }

  function toMarkdown(segs, id, timestamps) {
    const url = videoUrl(id);
    const head = `# ${videoTitle()}\n\n**Video:** ${url}\n\n`;
    const body = paragraphs(segs)
      .map((p) => (timestamps ? `[${fmtTime(p.start)}](${url}&t=${Math.floor(p.start)}s) ${p.text}` : p.text))
      .join("\n\n");
    return head + body + "\n";
  }

  function toSrt(segs) {
    return segs.map((s, i) => {
      const next = segs[i + 1];
      const end = next ? Math.max(next.start, s.start + 0.5) : s.start + 4;
      return `${i + 1}\n${srtTime(s.start)} --> ${srtTime(end)}\n${s.text}\n`;
    }).join("\n");
  }

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime + ";charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const safeName = () => videoTitle().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "transcript";

  // ------------------------------------------------------------------- UI
  /** Tiny DOM helper (no innerHTML — YouTube enforces Trusted Types). */
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null) el.append(c);
    return el;
  }

  const ui = {};
  let state = { id: null, segs: [], timestamps: true, query: "", activeRow: null };

  function buildUI() {
    if (ui.root) return;
    ui.fab = h("button", { class: "ytt-fab", title: "Show transcript (Alt+T)", onclick: togglePanel }, "📝 Transcript");
    ui.status = h("div", { class: "ytt-status" });
    ui.list = h("div", { class: "ytt-list" });
    ui.search = h("input", {
      class: "ytt-search", type: "search", placeholder: "Search transcript…",
      oninput: (e) => { state.query = e.target.value.toLowerCase(); renderList(); },
    });
    ui.tsToggle = h("input", {
      type: "checkbox", checked: true,
      onchange: (e) => { state.timestamps = e.target.checked; renderList(); },
    });
    const btn = (label, title, fn) => h("button", { class: "ytt-btn", title, onclick: fn }, label);

    ui.panel = h("div", { class: "ytt-panel", hidden: true },
      h("div", { class: "ytt-header" },
        h("strong", {}, "Transcript"),
        h("button", { class: "ytt-close", title: "Close", onclick: () => showPanel(false) }, "✕")),
      h("div", { class: "ytt-toolbar" },
        ui.search,
        h("label", { class: "ytt-check" }, ui.tsToggle, " Timestamps")),
      h("div", { class: "ytt-actions" },
        btn("Copy", "Copy to clipboard", copyText),
        btn(".txt", "Download plain text", () => download(`${safeName()}.txt`, toText(state.segs, state.timestamps), "text/plain")),
        btn(".md", "Download Markdown notes", () => download(`${safeName()}.md`, toMarkdown(state.segs, state.id, state.timestamps), "text/markdown")),
        btn(".srt", "Download subtitle file", () => download(`${safeName()}.srt`, toSrt(state.segs), "application/x-subrip"))),
      ui.list,
      ui.status);

    ui.root = h("div", { class: "ytt-root" }, ui.fab, ui.panel);
    document.body.appendChild(ui.root);
    updateFab();
  }

  function setStatus(msg, isError = false) {
    ui.status.textContent = msg;
    ui.status.classList.toggle("ytt-error", isError);
  }

  function renderList() {
    ui.list.replaceChildren();
    state.activeRow = null;
    const q = state.query;
    const rows = state.segs
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => !q || s.text.toLowerCase().includes(q))
      .map(({ s, i }) =>
        h("div", { class: "ytt-row", "data-i": String(i), onclick: () => seek(s.start) },
          state.timestamps ? h("span", { class: "ytt-time" }, fmtTime(s.start)) : null,
          h("span", { class: "ytt-text" }, s.text)));
    if (!rows.length && state.segs.length) rows.push(h("div", { class: "ytt-empty" }, "No lines match your search."));
    ui.list.append(...rows);
    if (state.segs.length) {
      const words = state.segs.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
      setStatus(`${state.segs.length} lines · ${words.toLocaleString()} words · click a line to jump there`);
    }
  }

  function seek(sec) {
    const v = document.querySelector("video");
    if (v) { v.currentTime = sec; v.play?.(); }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(toText(state.segs, state.timestamps));
      setStatus("Copied to clipboard ✓");
    } catch (_) {
      setStatus("Couldn't copy — try the .txt download instead.", true);
    }
  }

  function showPanel(show) {
    ui.panel.hidden = !show;
    ui.fab.classList.toggle("ytt-fab-open", show);
  }

  async function togglePanel() {
    if (!ui.panel.hidden) return showPanel(false);
    const id = currentVideoId();
    if (!id) return;
    showPanel(true);
    if (state.id === id && state.segs.length) return;

    state = { ...state, id, segs: [], query: "" };
    ui.search.value = "";
    ui.list.replaceChildren(h("div", { class: "ytt-empty" }, "Loading transcript…"));
    setStatus("");
    try {
      const segs = await loadTranscript(id);
      if (currentVideoId() !== id) return;
      state.segs = segs;
      renderList();
    } catch (err) {
      ui.list.replaceChildren();
      setStatus(err.message, true);
    }
  }

  // Highlight the line that's playing right now.
  document.addEventListener("timeupdate", (e) => {
    if (!ui.panel || ui.panel.hidden || !state.segs.length || e.target.tagName !== "VIDEO") return;
    const t = e.target.currentTime;
    let idx = -1;
    for (let i = 0; i < state.segs.length && state.segs[i].start <= t; i++) idx = i;
    const row = ui.list.querySelector(`.ytt-row[data-i="${idx}"]`);
    if (row === state.activeRow) return;
    state.activeRow?.classList.remove("ytt-active");
    state.activeRow = row;
    if (row) {
      row.classList.add("ytt-active");
      // keep it in view without scrolling the YouTube page itself
      const list = ui.list;
      if (!list.matches(":hover") &&
          (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)) {
        list.scrollTop = row.offsetTop - list.clientHeight / 3;
      }
    }
  }, true);

  function updateFab() {
    if (!ui.fab) return;
    const onWatch = !!currentVideoId();
    ui.fab.hidden = !onWatch;
    if (!onWatch || state.id !== currentVideoId()) showPanel(false);
  }

  // YouTube is a single-page app: react to its own navigation event.
  window.addEventListener("yt-navigate-start", () => {
    staleFirstLine = segmentsFromDOM()[0]?.text ?? null;
  });
  window.addEventListener("yt-navigate-finish", updateFab);
  window.addEventListener("popstate", updateFab);

  // Alt+T toggles the panel.
  window.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t" && currentVideoId()) {
      e.preventDefault();
      togglePanel();
    }
  });

  if (document.body) buildUI();
  else document.addEventListener("DOMContentLoaded", buildUI, { once: true });
})();
