/* ==========================================================================
   체스삼총사 · 데이터 갱신
   체스닷컴 공개 API에서 새 표준 체스 경기를 받아
   브라우저 안의 Stockfish(단일 스레드)로 분석해 DATA 형식의 퍼즐을 만든다.
   ========================================================================== */
(function () {
  "use strict";

  var PL = [
    { k: "seoa", nm: "서아", user: "isunyou7" },
    { k: "gunwoo", nm: "건우", user: "isunyou9" },
    { k: "seongho", nm: "성호", user: "bsh1668" }
  ];
  var KEY_GAMES = "ct-games-v2";
  var KEY_SEEN = "ct-seen-v2";
  var MAXG = 20;       // 선수별로 유지하는 경기 수
  var MAXNEW = 3;      // 한 번에 분석할 새 경기 수(선수별)
  var MS1 = 250;       // 후보 훑기(ms/국면)
  var MS2 = 900;       // 정답 수 심층 분석
  var MATE = 10000;

  var PNAME = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
  var PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  var busy = false;

  function app() { return window.CTApp; }
  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function opp(t) { return t === "w" ? "b" : "w"; }
  function hasBatchim(w) {
    var ch = w.charCodeAt(w.length - 1);
    if (!(ch >= 0xac00 && ch <= 0xd7a3)) return false;
    return (ch - 0xac00) % 28 !== 0;
  }
  function part(w, a, b) { return hasBatchim(w) ? a : b; }

  /* ---------- 상태 표시 ---------- */
  var stTimer = 0;
  function log(msg) {
    try {
      var el = $("ctLog");
      if (!el) {
        el = document.createElement("div");
        el.id = "ctLog";
        el.style.display = "none";
        document.body.appendChild(el);
      }
      el.textContent += String(msg) + "\n";
    } catch (e) { /* ignore */ }
  }
  function status(text, running) {
    var el = $("ctSt");
    if (!el) return;
    clearTimeout(stTimer);
    if (!text) { el.hidden = true; el.className = ""; return; }
    el.textContent = text;
    el.hidden = false;
    el.className = running ? "run" : "ok";
    if (!running) stTimer = setTimeout(function () { el.hidden = true; }, 8000);
  }

  /* ---------- Stockfish 작업자 ---------- */
  var worker = null, ready = null, active = null, waiters = [], rawCount = 0;

  function onMessage(e) {
    var s = typeof e.data === "string" ? e.data : (e.data && e.data.data) || "";
    if (!s) return;
    if (rawCount < 10) { rawCount++; log("msg " + rawCount + ": " + s.slice(0, 90)); }
    for (var i = 0; i < waiters.length; i++) {
      if (waiters[i].test(s)) {
        var w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve(s);
        return;
      }
    }
    if (active) {
      if (s.indexOf("info ") === 0 && s.indexOf(" score ") > 0) active.last = s;
      else if (s.indexOf("bestmove") === 0) {
        var a = active;
        active = null;
        clearTimeout(a.timer);
        a.resolve(parseGo(a.last, s));
      }
    }
  }

  function waitLine(test, ms) {
    return new Promise(function (resolve, reject) {
      var it = { test: test, resolve: resolve };
      it.timer = setTimeout(function () {
        var i = waiters.indexOf(it);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error("engine timeout"));
      }, ms || 10000);
      waiters.push(it);
    });
  }

  function boot() {
    if (ready) return ready;
    ready = new Promise(function (resolve, reject) {
      var w;
      try {
        w = new Worker("assets/stockfish.js");
      } catch (e) { ready = null; reject(e); return; }
      w.onmessage = onMessage;
      w.onerror = function (e) { log("worker error: " + (e && e.message)); };
      worker = w;
      log("boot: worker created");
      var p = waitLine(function (s) { return s.indexOf("uciok") === 0; }, 20000);
      w.postMessage("uci");
      p.then(function () {
        log("boot: uciok");
        resolve(w);
      }).catch(function (e) {
        log("boot failed: " + (e && e.message));
        ready = null;
        try { w.terminate(); } catch (_) {}
        worker = null;
        reject(e);
      });
    });
    return ready;
  }

  function parseGo(info, best) {
    var out = { best: null, cp: null, mate: null, pv: [], depth: 0 };
    if (info) {
      var d = info.match(/\bdepth (\d+)/); if (d) out.depth = +d[1];
      var c = info.match(/\bscore cp (-?\d+)/); if (c) out.cp = +c[1];
      var m = info.match(/\bscore mate (-?\d+)/); if (m) out.mate = +m[1];
      var v = info.match(/\bpv (.+)$/); if (v) out.pv = v[1].trim().split(/\s+/);
    }
    var b = best.match(/^bestmove\s+(\S+)/);
    if (b && b[1] !== "0000" && b[1] !== "(none)") out.best = b[1];
    return out;
  }

  function go(fen, ms) {
    return new Promise(function (resolve, reject) {
      if (!worker) { reject(new Error("engine not ready")); return; }
      var a = { last: null, resolve: resolve };
      a.timer = setTimeout(function () {
        if (active === a) { active = null; resolve(parseGo(a.last, "bestmove 0000")); }
      }, ms + 25000);
      active = a;
      worker.postMessage("position fen " + fen);
      worker.postMessage("go movetime " + ms);
    });
  }

  /* 점수를 백 기준 센티폰으로. turn = 그 국면의 차례 */
  function whiteScore(r, turn) {
    var v;
    if (r.mate !== null && r.mate !== undefined) {
      v = (r.mate > 0 ? 1 : -1) * (MATE - Math.min(99, Math.abs(r.mate)) * 10);
    } else if (r.cp !== null && r.cp !== undefined) {
      v = r.cp;
    } else return null;
    return turn === "w" ? v : -v;
  }

  /* ---------- PGN → 수순 ---------- */
  function pgnMoves(pgn) {
    var lines = String(pgn || "").replace(/\r/g, "\n").split("\n");
    var mt = "";
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;
      if (/^\[[A-Za-z]+\s+".*"\]$/.test(ln)) continue;
      mt += ln + " ";
    }
    mt = mt.replace(/\{[^}]*\}/g, " ").replace(/\([^)]*\)/g, " ").replace(/\$\d+/g, " ");
    var toks = mt.split(/\s+/), out = [];
    for (var j = 0; j < toks.length; j++) {
      var t = toks[j];
      if (!t) continue;
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) break;
      t = t.replace(/^\d+\.+/, "");
      if (!t || t === "...") continue;
      if (/^[a-hRNBQKOo]/.test(t) === false) continue;
      out.push(t);
    }
    return out;
  }

  function replay(sans) {
    var c = new Chess(), plies = [];
    for (var i = 0; i < sans.length; i++) {
      var before = c.fen(), turn = c.turn(), mv = null;
      try { mv = c.move(sans[i]); } catch (e) { mv = null; }
      if (!mv) break;
      plies.push({
        before: before, turn: turn, san: mv.san,
        uci: mv.from + mv.to + (mv.promotion || ""), ply: i
      });
    }
    return { plies: plies, mate: c.in_checkmate(), over: c.game_over() };
  }

  function sanOf(fen, uci) {
    if (!uci || uci.length < 4) return null;
    var c = new Chess(fen), mv = null;
    try {
      mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    } catch (e) { mv = null; }
    return mv ? mv.san : null;
  }

  function pvSan(fen, list, mx) {
    var c = new Chess(fen), out = [], n = +(fen.split(" ")[5] || 1), turn = fen.split(" ")[1];
    var lim = Math.min((list || []).length, mx || 6);
    for (var i = 0; i < lim; i++) {
      var u = list[i];
      if (!u || u.length < 4) break;
      var mv = null;
      try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); } catch (e) { mv = null; }
      if (!mv) break;
      if (turn === "w") out.push(n + "." + mv.san);
      else { out.push(n + "..." + mv.san); n++; }
      turn = turn === "w" ? "b" : "w";
    }
    return out.join(" ");
  }

  function fenAfter(fen, uci) {
    var c = CF(fen);
    try {
      var mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
      if (!mv) return null;
      return c.fen();
    } catch (e) { return null; }
  }

  function featOf(fen, uci) {
    var f = { san: null, cap: null, mate: false, check: false, promo: null, castle: false };
    if (!uci || uci.length < 4) return f;
    var c = new Chess(fen);
    var to = uci.slice(2, 4);
    var target = c.get(to);
    try {
      var mv = c.move({ from: uci.slice(0, 2), to: to, promotion: uci[4] || undefined });
      if (!mv) return f;
      f.san = mv.san;
      f.cap = target && target.color !== mv.color ? target : null;
      f.mate = c.in_checkmate();
      f.check = c.in_check();
      f.promo = mv.promotion || null;
      f.castle = /^O-O/.test(mv.san);
    } catch (e) { /* ignore */ }
    return f;
  }

  /* ---------- 체스닷컴 ---------- */
  function api(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error(url + " → HTTP " + r.status);
      return r.json();
    });
  }

  function latestMonth(user) {
    return api("https://api.chess.com/pub/player/" + encodeURIComponent(user) + "/games/archives")
      .then(function (a) {
        var arch = (a && a.archives) || [];
        if (!arch.length) return { url: null, games: [] };
        var last = arch[arch.length - 1];
        return api(last).then(function (m) {
          var gs = (m && m.games) || [];
          return { url: last, games: gs.filter(function (g) { return g.rules === "chess" && g.pgn; }) };
        });
      });
  }

  function myColor(g, user) {
    return ((g.white && g.white.username) || "").toLowerCase() === user.toLowerCase() ? "w" : "b";
  }
  function kst(ms) { return new Date(ms * 1000 + 9 * 3600 * 1000); }
  function mdKey(ms) {
    var d = kst(ms);
    return (d.getUTCMonth() + 1) + "/" + pad(d.getUTCDate());
  }
  function mdNum(s) {
    var p = String(s || "0/0").split("/");
    return (+p[0] || 0) * 40 + (+p[1] || 0);
  }
  function ymd(ms) {
    var d = kst(ms);
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }

  function tcName(g) {
    var cls = { rapid: "래피드", blitz: "블리츠", bullet: "불릿", daily: "데일리" }[g.time_class] || g.time_class || "";
    var tc = String(g.time_control || "");
    if (g.time_class === "daily") {
      var days = tc.split("/")[1];
      return (days ? Math.round(+days / 86400) + "일 " : "") + "데일리";
    }
    var base = parseInt(tc.split("+")[0], 10), inc = parseInt(tc.split("+")[1] || "0", 10);
    if (!base || isNaN(base)) return cls;
    var b = base < 60 ? base + "초" : Math.round(base / 60) + "분";
    return b + (inc ? "+" + inc + "초 " : " ") + cls;
  }

  function loadJSON(key, def) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return def;
      var v = JSON.parse(raw);
      return v == null ? def : v;
    } catch (e) { return def; }
  }
  function saveJSON(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
  }

  /* ---------- 새 경기 가려내기 ---------- */
  function pickNew(pk, games, seen, skip) {
    var data = app().data[pk] || [];
    var have = {}, newest = null;
    data.forEach(function (g) {
      var k = String(g.d || "") + "|" + String(g.op || "").toLowerCase();
      have[k] = (have[k] || 0) + 1;
      var n = mdNum(g.d);
      if (newest === null || n > newest) newest = n;
    });
    var asc = games.slice().sort(function (a, b) { return a.end_time - b.end_time; });
    var cnt = {}, fresh = [];
    for (var i = 0; i < asc.length; i++) {
      var g = asc[i];
      var col = myColor(g, userOf(pk));
      var o = String(((col === "w" ? g.black : g.white) || {}).username || "");
      var k2 = mdKey(g.end_time) + "|" + o.toLowerCase();
      cnt[k2] = (cnt[k2] || 0) + 1;
      var known = !!skip[g.end_time];
      var countOk = cnt[k2] <= (have[k2] || 0);
      // 이미 앱에 있는 가장 최근 경기보다 오래된 경기는 '새 경기'가 아니다
      var older = newest !== null && mdNum(mdKey(g.end_time)) < newest;
      if (known || countOk || older) { skip[g.end_time] = 1; continue; }
      fresh.push(g);
    }
    return fresh;
  }
  function userOf(pk) {
    for (var i = 0; i < PL.length; i++) if (PL[i].k === pk) return PL[i].user;
    return "";
  }

  /* ---------- 퍼즐 문장 ---------- */
  function gradeWord(loss) {
    if (loss >= 600) return "큰 실수예요";
    if (loss >= 250) return "실수예요";
    if (loss >= 90) return "아쉬운 수예요";
    return "괜찮은 수예요";
  }

  function hintFor(feat, bestSan, pos) {
    if (feat.mate) return "지금 한 수 만에 체크메이트가 있어요. 상대 킹이 도망갈 칸을 모두 막는 수를 찾아봐요.";
    if (feat.cap && PVAL[feat.cap.type] >= 3)
      return "상대 " + PNAME[feat.cap.type] + part(PNAME[feat.cap.type], "을", "를") + " 그냥 잡을 수 있는 칸이 보여요. 그 말을 지켜 주는 상대 말이 있는지 먼저 확인해요.";
    if (feat.check) return "체크를 걸면 상대는 응수하느라 다른 수를 둘 수 없어요. 체크할 수 있는 칸을 찾아봐요.";
    if (feat.promo) return "폰을 끝줄까지 밀어 퀸으로 만들 수 있어요.";
    return "상대가 방금 둔 수가 무엇을 노리는지 보고, 내 말 중에 공격받고 있는 말이 있는지 확인해요.";
  }

  function titleFor(feat, loss) {
    if (feat.mate) return "한 수 체크메이트";
    if (feat.cap && feat.cap.type === "q") return "공짜 퀸";
    if (feat.cap && PVAL[feat.cap.type] >= 3) return "공짜 말";
    if (feat.cap && PVAL[feat.cap.type] === 1) return "공짜 폰";
    if (feat.check) return "체크로 공격";
    if (feat.castle) return "킹을 안전하게";
    if (loss < 40) return "잘 둔 장면";
    return "더 좋은 수";
  }

  function buildPuzzle(x, deep, meta, plies, pk) {
    var p = x.p;
    var bestUci = (deep && deep.best) || x.best;
    var feat = featOf(p.before, bestUci);
    var bestSan = feat.san || sanOf(p.before, bestUci) || "?";
    var next = plies[p.ply + 1] || null;
    var n = Math.floor(p.ply / 2) + 1;
    var good = x.loss < 60;

    var W = [p.uci];
    if (next) W.push(next.uci);

    var ws;
    if (next) {
      ws = n + (p.turn === "w" ? "." : "...") + p.san + " " +
        (p.turn === "w" ? n : n + 1) + (next.turn === "w" ? "." : "...") + next.san +
        " — " + gradeWord(Math.max(0, x.loss));
    } else {
      ws = n + (p.turn === "w" ? "." : "...") + p.san + " — " + gradeWord(Math.max(0, x.loss));
    }

    var xText;
    if (good) {
      xText = "실제 경기에서도 " + p.san + part(p.san, "을", "를") + " 두었어요. 이 장면은 " +
        (feat.mate ? "체크메이트로 끝내는 정확한 마무리였어요." : "정확하게 좋은 수를 찾았어요. 잘했어요!");
    } else {
      xText = "실제로는 " + p.san + part(p.san, "을", "를") + " 두었어요. " + gradeWord(x.loss) + ". ";
      if (feat.mate) xText += bestSan + "이면 바로 체크메이트였어요.";
      else if (feat.cap && PVAL[feat.cap.type] >= 3)
        xText += bestSan + "로 상대 " + PNAME[feat.cap.type] + part(PNAME[feat.cap.type], "을", "를") + " 잡는 게 훨씬 좋았어요.";
      else xText += "최선은 " + bestSan + part(bestSan, "이었어요", "였어요") + ".";
      if (x.replyBest && x.loss >= 250) {
        var af2 = fenAfter(p.before, p.uci);
        var rf = af2 ? featOf(af2, x.replyBest) : null;
        var rs = af2 ? sanOf(af2, x.replyBest) : null;
        if (rs && rf && rf.cap && PVAL[rf.cap.type] >= 3)
          xText += " 그대로 두면 상대의 " + rs + "로 " + PNAME[rf.cap.type] +
            part(PNAME[rf.cap.type], "을", "를") + " 잃을 수 있었어요.";
        else if (rs && rf && rf.mate)
          xText += " 그대로 두면 상대의 " + rs + " 체크메이트를 막기 어려웠어요.";
      }
    }

    var pvText = pvSan(p.before, deep && deep.pv, 6) || bestSan;
    var adv = deep ? { cp: deep.cp, mate: deep.mate } : null;
    var wTxt = null;
    try {
      wTxt = explainFromPosition({ fen: p.before, best: bestUci, played: p.uci, adv: adv, loss: Math.max(0, x.loss || 0), W: W });
    } catch (e) { wTxt = null; }
    if (!wTxt) {
      var why1 = feat.mate ? bestSan + "는 체크메이트예요. 상대 킹이 갈 수 있는 칸을 모두 막았어요."
        : (feat.cap && PVAL[feat.cap.type] >= 3) ? bestSan + "는 상대 " + PNAME[feat.cap.type] + part(PNAME[feat.cap.type], "을", "를") + " 잡는 수예요."
        : feat.check ? bestSan + "는 체크를 걸어 상대가 응수하도록 만드는 수예요."
        : feat.promo ? bestSan + "는 폰을 퀸으로 승격하는 수예요."
        : bestSan + "는 이 장면에서 가장 좋은 수예요.";
      var why2 = good ? "실제 경기에서도 " + p.san + "를 두어 잘 풀었어요." : xText;
      wTxt = why1 + " " + why2;
    }
    var explain = { w: wTxt, v: pvText, t: [titleFor(feat, x.loss)] };

    return {
      t: titleFor(feat, x.loss),
      explain: explain,
      mv: n + "수 · " + meta.pl.nm + " 차례",
      f: p.before,
      o: p.turn,
      L: [[bestUci]],
      main: bestSan,
      W: W,
      ws: ws,
      h: hintFor(feat, bestSan, p),
      x: xText
    };
  }

  function resultWord(r) {
    if (r === "win") return "승";
    if (r === "loss") return "패";
    return "무";
  }

  function gameObj(meta, puzzles, plies, mate) {
    var data = app().data;
    var arr = (data[meta.pl.k] || []).slice();
    var id = arr.reduce(function (m, g) { return Math.max(m, g.id || 0); }, 0) + 1;
    var d = kst(meta.end);
    var dd = (d.getUTCMonth() + 1) + "/" + pad(d.getUTCDate());
    var ym = ymd(meta.end);
    var colorName = function (c) { return c === "w" ? "백" : "흑"; };
    var oppCol = opp(meta.color);
    var res = resultWord(meta.me.result);
    var resKo = res === "무" ? "무승부" : res;
    var note = meta.oppName + "(" + colorName(oppCol) + ") vs " + meta.pl.nm + "(" +
      colorName(meta.color) + ") · " + meta.tc + " · " + plies + "수 만에 " +
      (mate ? "체크메이트로 " : "") + resKo + ". " +
      (puzzles.every(function (p) { return p.t.indexOf("잘 둔") >= 0 || p.t === "공짜 퀸" || p.t === "공짜 말" || p.t === "공짜 폰" || p.t === "한 수 체크메이트"; })
        ? "잘 둔 장면 " + puzzles.length + "개를 골랐어요."
        : "엔진이 찾은 장면 " + puzzles.length + "개예요.");

    return {
      id: id,
      tag: "[" + meta.pl.user + "][" + ym + "][" + meta.oppName + "] (" + id + ")",
      d: dd,
      op: meta.oppName,
      c: colorName(meta.color),
      r: res,
      tc: meta.tc,
      note: note,
      u: meta.url,
      P: puzzles
    };
  }

  /* ---------- 한 경기 분석 ---------- */
  function analyse(g, meta, onProg) {
    var sans = pgnMoves(g.pgn);
    log("analyse " + meta.oppName + ": pgn " + String(g.pgn || "").length + " chars, " + sans.length + " moves");
    if (sans.length < 8) return Promise.resolve(null);
    var rp = replay(sans);
    var plies = rp.plies;
    log("  replay " + plies.length + " plies, mate=" + rp.mate + ", last=" + (plies.length ? plies[plies.length - 1].san : "-"));
    if (plies.length < 8) return Promise.resolve(null);

    var cands = plies.filter(function (p) {
      return p.turn === meta.color && p.ply >= 8 && p.ply <= plies.length - 6;
    });
    if (!cands.length) cands = plies.filter(function (p) { return p.turn === meta.color; });
    if (cands.length > 16) {
      var step = cands.length / 16, s = [];
      for (var i = 0; i < 16; i++) s.push(cands[Math.floor(i * step)]);
      cands = s;
    }

    var res = [], chain = Promise.resolve();
    cands.forEach(function (p, idx) {
      chain = chain.then(function () {
        onProg && onProg(idx + 1, cands.length);
        return go(p.before, MS1).then(function (rb) {
          var before = whiteScore(rb, p.turn);
          var af = fenAfter(p.before, p.uci);
          if (before === null || !af) return;
          return go(af, MS1).then(function (ra) {
            var after = whiteScore(ra, opp(p.turn));
            if (after === null) return;
            var sign = meta.color === "w" ? 1 : -1;
            res.push({
              p: p, best: rb.best,
              score: before * sign,
              loss: (before - after) * sign,
              replyBest: ra.best
            });
            log("  ply " + p.ply + " " + p.san + " best=" + rb.best + " cp=" + rb.cp + "/" + rb.mate + " loss=" + Math.round((before - after) * sign));
          });
        });
      });
    });

    return chain.then(function () {
      log("  screened " + res.length + "/" + cands.length);
      var tact = function (x) {
        var f = featOf(x.p.before, x.best);
        return f.mate || f.check || (f.cap && PVAL[f.cap.type] >= 3);
      };
      var blunders = res.filter(function (x) {
        return (tact(x) && x.loss >= 120) || x.loss >= 250;
      }).sort(function (a, b) { return b.loss - a.loss; }).slice(0, 2);
      var picks = blunders.slice();
      if (picks.length < 2) {
        var used = {};
        picks.forEach(function (x) { used[x.p.ply] = 1; });
        var goods = res.filter(function (x) {
          return x.loss < 40 && x.score >= 0 && !used[x.p.ply] && tact(x);
        }).sort(function (a, b) { return b.score - a.score; });
        while (picks.length < 2 && goods.length) picks.push(goods.shift());
      }
      if (!picks.length) {
        res.slice().sort(function (a, b) { return a.loss - b.loss; }).slice(0, 2).forEach(function (x) { picks.push(x); });
      }
      picks.sort(function (a, b) { return a.p.ply - b.p.ply; });

      var out = [], dchain = Promise.resolve();
      picks.slice(0, 3).forEach(function (x) {
        dchain = dchain.then(function () {
          return go(x.p.before, MS2).then(function (deep) {
            out.push(buildPuzzle(x, deep, meta, plies, meta.pl.k));
          }, function () {
            out.push(buildPuzzle(x, null, meta, plies, meta.pl.k));
          });
        });
      });
      return dchain.then(function () {
        log("  puzzles " + out.length);
        return out.length ? { puzzles: out, plies: plies.length, mate: rp.mate } : null;
      });
    });
  }

  /* ==========================================================================
     v4.2 · 해설 만들기 (구형 저장 경기 보완 + 새 경기)
     - explain 이 없는 퍼즐은 지금 화면(Stockfish)으로 그 자리에서 한국어 해설을 만든다.
     - 점수만 말하지 않고, 어떤 말이 어디를 노렸고 / 정답 수가 무엇을 막고 지켰고 /
       실제로 둔 수가 무엇을 열어 줬는지 말과 칸으로 쓴다.
     ========================================================================== */
  var KO2 = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
  var VAL2 = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  var FILES = "abcdefgh";

  function pb(w, a, b) { return hasBatchim(w) ? a : b; }
  function normFen(fen) {
    var p = String(fen || "").trim().split(/\s+/);
    if (p.length >= 6) return p.slice(0, 6).join(" ");
    if (p.length < 2) p[1] = "w";
    if (p.length < 3) p[2] = "-";
    if (p.length < 4) p[3] = "-";
    if (p.length < 5) p[4] = "0";
    if (p.length < 6) p[5] = "1";
    return p.join(" ");
  }
  function CF(fen) { return new Chess(normFen(fen)); }
  function rob(w) { return w + pb(w, "으로", "로"); }

  /* ---------- 판 지도 ---------- */
  function parseMap(fen) {
    var m = {};
    String(fen || "").split(" ")[0].split("/").forEach(function (row, ri) {
      var c = 0;
      for (var i = 0; i < row.length; i++) {
        var ch = row[i];
        if (/[1-8]/.test(ch)) c += +ch;
        else { m[FILES[c] + (8 - ri)] = ch; c++; }
      }
    });
    return m;
  }
  function fenFromMap(map, fen) {
    var ranks = [];
    for (var r = 8; r >= 1; r--) {
      var row = "", empty = 0;
      for (var f = 0; f < 8; f++) {
        var p = map[FILES[f] + r];
        if (p) { if (empty) { row += empty; empty = 0; } row += p; }
        else empty++;
      }
      if (empty) row += empty;
      ranks.push(row);
    }
    var parts = String(fen).split(" ");
    parts[0] = ranks.join("/");
    return parts.join(" ");
  }
  function sqName(f, r) { return (f >= 0 && f < 8 && r >= 1 && r <= 8) ? FILES[f] + r : null; }
  function attacksOf(map, sq) {
    var p = map[sq];
    if (!p) return [];
    var low = p.toLowerCase(), white = p === p.toUpperCase();
    var f = FILES.indexOf(sq[0]), r = +sq[1], out = [];
    function add(nf, nr) { var s = sqName(nf, nr); if (s) out.push(s); }
    function ray(df, dr) {
      for (var i = 1; i < 8; i++) {
        var s = sqName(f + df * i, r + dr * i);
        if (!s) break;
        out.push(s);
        if (map[s]) break;
      }
    }
    if (low === "p") { var d = white ? 1 : -1; add(f - 1, r + d); add(f + 1, r + d); }
    else if (low === "n") {
      [[-1, 2], [1, 2], [-1, -2], [1, -2], [-2, 1], [2, 1], [-2, -1], [2, -1]].forEach(function (o) { add(f + o[0], r + o[1]); });
    }
    else if (low === "k") {
      for (var df = -1; df <= 1; df++) for (var dr = -1; dr <= 1; dr++) if (df || dr) add(f + df, r + dr);
    }
    else if (low === "b") { ray(1, 1); ray(1, -1); ray(-1, 1); ray(-1, -1); }
    else if (low === "r") { ray(1, 0); ray(-1, 0); ray(0, 1); ray(0, -1); }
    else if (low === "q") {
      ray(1, 1); ray(1, -1); ray(-1, 1); ray(-1, -1);
      ray(1, 0); ray(-1, 0); ray(0, 1); ray(0, -1);
    }
    return out;
  }
  function attackersOf(map, color, target) {
    var out = [];
    Object.keys(map).forEach(function (sq) {
      var p = map[sq];
      if (!p) return;
      if ((p === p.toUpperCase()) !== (color === "w")) return;
      if (attacksOf(map, sq).indexOf(target) >= 0) out.push(sq);
    });
    return out;
  }
  function hangingOf(map, us) {
    var out = [];
    Object.keys(map).forEach(function (sq) {
      var p = map[sq];
      if (!p) return;
      var white = p === p.toUpperCase();
      if ((white ? "w" : "b") !== us) return;
      var t = p.toLowerCase();
      if (t === "k" || VAL2[t] < 3) return;
      var att = attackersOf(map, opp(us), sq);
      if (!att.length) return;
      var dfd = attackersOf(map, us, sq);
      if (dfd.length) {
        var at2 = att.filter(function (a) { return map[a].toLowerCase() !== "k"; });
        if (!at2.length) return;
        att = at2;
      }
      var cheap = Math.min.apply(null, att.map(function (a) { return VAL2[map[a].toLowerCase()]; }));
      if (!dfd.length || cheap < VAL2[t]) out.push({ sq: sq, type: t, v: VAL2[t], by: att });
    });
    return out;
  }
  function flipFen(fen) {
    var p = String(fen).split(" ");
    p[1] = p[1] === "w" ? "b" : "w";
    p[3] = "-";
    return p.join(" ");
  }
  function matesIn1(fen) {
    var c;
    try { c = CF(fen); } catch (e) { return []; }
    if (c.in_check()) return [];
    var out = [], ms = c.moves({ verbose: true });
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i], san = m.san;
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      if (c.in_checkmate()) out.push(san);
      c.undo();
      if (out.length > 4) break;
    }
    return out;
  }
  function threatMates(fen) {
    try { if (CF(fen).in_check()) return []; } catch (e) { return []; }
    return matesIn1(flipFen(fen));
  }
  function blockedMates(fen, us) {
    var map = parseMap(fen), out = [];
    Object.keys(map).forEach(function (sq) {
      var p = map[sq];
      if (!p) return;
      var white = p === p.toUpperCase();
      if ((white ? "w" : "b") !== us) return;
      var t = p.toLowerCase();
      if (t === "k" || t === "p" || VAL2[t] < 3) return;
      var m2 = {}; Object.keys(map).forEach(function (k) { m2[k] = map[k]; });
      delete m2[sq];
      var f2 = fenFromMap(m2, fen);
      var ms = matesIn1(flipFen(f2));
      if (ms.length) {
        var src = mateSource(f2, ms[0], true);
        out.push({ sq: sq, type: t, mate: ms[0], mateType: src ? src.type : null, mateFrom: src ? src.from : null, mateTo: src ? src.to : null });
      }
    });
    return out;
  }
  function sanAt(fen, from, to, promo) {
    try {
      var c = new Chess(fen), m = c.move({ from: from, to: to, promotion: promo });
      return m ? m.san : null;
    } catch (e) { return null; }
  }
  function softScore(r, turn) {
    if (!r) return null;
    var v;
    if (r.mate !== null && r.mate !== undefined) v = (r.mate > 0 ? 1 : -1) * (10000 - Math.min(99, Math.abs(r.mate)) * 10);
    else if (r.cp !== null && r.cp !== undefined) v = r.cp;
    else return null;
    return turn === "w" ? v : -v;
  }

  /* ---------- 정답 수가 하는 일 ---------- */
  function bestFacts(fen, uci) {
    var c;
    try { c = CF(fen); } catch (e) { return null; }
    var from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4] || undefined;
    var piece = c.get(from);
    if (!piece) return null;
    var cap = c.get(to), mv;
    try { mv = c.move({ from: from, to: to, promotion: promo }); } catch (e) { mv = null; }
    if (!mv) return null;
    var f = {
      san: mv.san, kind: piece.type, from: from, to: to,
      cap: cap ? cap.type : null, capV: cap ? VAL2[cap.type] : 0,
      mate: c.in_checkmate(), check: c.in_check(),
      promo: !!mv.promotion, castle: /^O-O/.test(mv.san),
      inCheck: false, gain: 0, recap: false, recapName: null, kingOnly: false,
      free: false, defends: null, escape: null, fork: [], line: null, mateThreat: []
    };
    var after = parseMap(c.fen());
    var us = piece.color, them = opp(us);
    if (cap) {
      var oppAtt = attackersOf(after, them, to);
      var ownDef = attackersOf(after, us, to);
      var nonKing = oppAtt.filter(function (a) { return after[a].toLowerCase() !== "k"; });
      if (!oppAtt.length) { f.free = true; f.gain = f.capV; }
      else if (nonKing.length) {
        var ck = Math.min.apply(null, nonKing.map(function (a) { return VAL2[after[a].toLowerCase()]; }));
        f.gain = f.capV - Math.min(VAL2[f.kind], ck);
        f.recap = true;
        f.recapName = KO2[after[nonKing[0]].toLowerCase()];
      } else if (ownDef.length) { f.free = true; f.gain = f.capV; f.kingOnly = true; }
      else { f.gain = f.capV - VAL2[f.kind]; f.recap = true; f.recapName = "킹"; }
    }
    // 새로 노리는 상대 큰 말
    var before = parseMap(fen);
    var nowAtk = attacksOf(after, to);
    var beforeAtk = piece ? attacksOf(before, from) : [];
    nowAtk.forEach(function (s) {
      var p = after[s];
      if (!p) return;
      var white = p === p.toUpperCase();
      if ((white ? "w" : "b") !== them) return;
      if (VAL2[p.toLowerCase()] < 3) return;
      if (beforeAtk.indexOf(s) >= 0) return;
      f.fork.push([s, p.toLowerCase()]);
    });
    if (f.fork.length === 1) { f.line = f.fork[0]; f.fork = []; }
    // 내 말 지키기
    Object.keys(after).forEach(function (s) {
      if (f.defends) return;
      var p = after[s];
      if (!p) return;
      var white = p === p.toUpperCase();
      if ((white ? "w" : "b") !== us) return;
      var t = p.toLowerCase();
      if (t === "k") return;
      if (VAL2[t] < 3) {
        if (t !== "p") return;
        var ksq = null;
        Object.keys(after).forEach(function (q) { if ((after[q] === "K" && us === "w") || (after[q] === "k" && us === "b")) ksq = q; });
        if (!ksq || Math.max(Math.abs(FILES.indexOf(s[0]) - FILES.indexOf(ksq[0])), Math.abs(+s[1] - +ksq[1])) > 1) return;
      }
      if (!attackersOf(before, them, s).length) return;
      if (attackersOf(before, us, s).length) return;
      if (attackersOf(after, us, s).indexOf(to) >= 0) f.defends = { sq: s, type: t };
    });
    // 도망
    if (attackersOf(before, them, from).length && !attackersOf(after, them, to).length) f.escape = { from: from, type: f.kind };
    // 다음 수 메이트 위협
    f.mateThreat = threatMates(c.fen());
    f.inCheck = CF(fen).in_check();
    return f;
  }

  function mateSource(fen, san, flip) {
    var c;
    try { c = CF(flip ? flipFen(fen) : fen); } catch (e) { return null; }
    var ms = c.moves({ verbose: true });
    for (var i = 0; i < ms.length; i++) {
      if (ms[i].san === san) {
        var p = c.get(ms[i].from);
        return p ? { from: ms[i].from, to: ms[i].to, type: p.type } : null;
      }
    }
    return null;
  }
  function blocksLine(fen, uci, mateSan) {
    var src = mateSource(fen, mateSan, true);
    if (!src) return false;
    var to = uci.slice(2, 4);
    var f1 = FILES.indexOf(src.from[0]), r1 = +src.from[1];
    var f2 = FILES.indexOf(src.to[0]), r2 = +src.to[1];
    var df = Math.sign(f2 - f1), dr = Math.sign(r2 - r1);
    if (!(df === 0 || dr === 0 || Math.abs(f2 - f1) === Math.abs(r2 - r1))) return false;
    for (var i = 1; i < 8; i++) {
      var s = sqName(f1 + df * i, r1 + dr * i);
      if (!s || s === src.to) break;
      if (s === to) return true;
    }
    return false;
  }
  function kingEscape(fen, uci) {
    var us = fen.split(" ")[1], k0 = null, before = [];
    var map = parseMap(fen);
    Object.keys(map).forEach(function (s) { if ((us === "w" ? "K" : "k") === map[s]) k0 = s; });
    if (!k0) return null;
    var c0 = CF(fen);
    c0.moves({ verbose: true }).forEach(function (m) { if (m.from === k0) before.push(m.to); });
    var af = fenAfter(fen, uci);
    if (!af) return null;
    var map2 = parseMap(af), k1 = null;
    Object.keys(map2).forEach(function (s) { if ((us === "w" ? "K" : "k") === map2[s]) k1 = s; });
    var afterL = [];
    CF(af).moves({ verbose: true }).forEach(function (m) { if (m.from === k1) afterL.push(m.to); });
    for (var i = 0; i < afterL.length; i++) if (before.indexOf(afterL[i]) < 0) return afterL[i];
    return null;
  }

  /* ---------- 실제로 둔 수 ---------- */
  function playedFacts(fen, uci) {
    var c;
    try { c = CF(fen); } catch (e) { return null; }
    var p = c.get(uci.slice(0, 2));
    if (!p) return null;
    var mv;
    try { mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined }); } catch (e) { mv = null; }
    if (!mv) return null;
    var us = p.color, after = parseMap(c.fen());
    var out = { san: mv.san, from: uci.slice(0, 2), to: uci.slice(2, 4), mates: matesIn1(c.fen()), hanging: hangingOf(after, us) };
    out.hanging.forEach(function (h) {
      var ms = c.moves({ verbose: true });
      for (var i = 0; i < ms.length; i++) {
        if (ms[i].to === h.sq) { h.capSan = ms[i].san; h.capBy = (after[ms[i].from] || "").toLowerCase(); break; }
      }
    });
    return out;
  }

  /* ---------- 문장 ---------- */
  function advText(a) {
    if (!a) return "";
    if (a.mate !== null && a.mate !== undefined) {
      if (a.mate > 0) return a.mate === 1 ? "이 수를 두면 바로 체크메이트로 끝나요." : "이 수를 두면 " + a.mate + "수 안에 체크메이트로 끝나요.";
      return "";
    }
    var cp = a.cp;
    if (cp === null || cp === undefined) return "";
    if (cp >= 150) return "이 수를 두면 " + Math.round(cp / 100) + "점 앞서요.";
    if (cp >= 50) return "이 수를 두면 조금 앞서요.";
    if (cp <= -150) return "이 수가 가장 버티는 수지만, 아직 " + Math.round(-cp / 100) + "점 뒤져 있어요.";
    if (cp <= -50) return "이 수로 조금 버티지만, 아직 조금 뒤져 있어요.";
    return "이 수를 두면 형세는 거의 반반이에요.";
  }
  function bestPart(f, blockers, oppThreat, fen) {
    var san = f.san, mine = KO2[f.kind], out = [];
    if (f.mate) return [san + pb(san, "은", "는") + " 한 수 체크메이트예요. 상대 킹이 도망갈 칸이 하나도 없어서 이 수로 경기가 바로 끝나요."];
    if (oppThreat.length) {
      var t = oppThreat[0], src = mateSource(fen, t, true);
      var head = src ? "지금 상대 " + KO2[src.type] + pb(KO2[src.type], "이", "가") + " " + src.from + "에서 " + src.to + "로 들어와 " + t + " 메이트를 노리고 있었어요."
                     : "지금 상대는 다음 수 " + t + " 메이트를 노리고 있었어요.";
      var body;
      if (f.cap) body = san + "로 상대 " + KO2[f.cap] + pb(KO2[f.cap], "을", "를") + " 잡으면서 그 메이트 길까지 한 번에 막아요.";
      else if (f.check) body = san + "로 먼저 체크를 걸어 상대가 메이트를 준비할 틈을 주지 않아요.";
      else if (f.kind === "k") body = san + "로 킹을 " + f.to + "로 피해 그 메이트에서 벗어나요.";
      else if (blocksLine(fen, f.uci, t)) body = san + "로 그 메이트가 지나가는 길을 막아요.";
      else if (kingEscape(fen, f.uci)) body = san + "로 킹이 " + kingEscape(fen, f.uci) + "로 숨을 자리를 만들어요.";
      else if (f.defends) body = san + "로 " + f.defends.sq + "의 내 " + KO2[f.defends.type] + pb(KO2[f.defends.type], "을", "를") + " 지켜서 그 메이트를 막아요.";
      else if (src) body = san + pb(san, "은", "는") + " 상대 " + KO2[src.type] + "의 " + t + " 메이트를 막는 자리를 잡아요.";
      else body = san + pb(san, "은", "는") + " 그 메이트를 피하는 수예요.";
      return [head + " " + body];
    }
    var keep = blockers.filter(function (b) { return !(b.sq === f.from && b.type === f.kind); });
    if (keep.length && !f.cap && !f.check) {
      var b = keep[0], src2 = b.mateFrom ? { from: b.mateFrom, to: b.mateTo, type: b.mateType } : mateSource(fen, b.mate, true);
      if (src2 && src2.type) out.push("지금 상대 " + KO2[src2.type] + "(" + src2.from + ")이 " + src2.to + "로 들어오는 " + b.mate + " 메이트 길을 " + b.sq + "의 " + KO2[b.type] + pb(KO2[b.type], "이", "가") + " 가로막고 있어요. " + san + pb(san, "은", "는") + " 그 가로막이를 그대로 두는 수예요.");
      else out.push("지금 " + b.sq + "의 " + KO2[b.type] + pb(KO2[b.type], "이", "가") + " 상대 공격 길을 가로막고 있어요. " + san + pb(san, "은", "는") + " 그 가로막이를 그대로 두는 수예요.");
      return out;
    }
    if (f.cap) {
      var cn = KO2[f.cap], cv = f.capV, s;
      if (cv >= 3) {
        if (f.gain <= 0) s = san + "로 상대 " + cn + "(" + cv + "점)" + pb(cn, "을", "를") + " 잡아요. 다만 되잡히기 때문에 이 교환은 서로 손해가 없어요.";
        else if (f.kingOnly) s = san + "로 상대 " + cn + "(" + cv + "점)" + pb(cn, "을", "를") + " 잡아요. 상대 킹이 그 자리를 지키는 것처럼 보여도 내가 그 칸을 지켜서 킹은 잡으러 올 수 없어요.";
        else if (!f.recap) s = san + "로 " + f.to + "의 상대 " + cn + "(" + cv + "점)" + pb(cn, "을", "를") + " 공짜로 잡아요. 그 말을 지켜 주는 상대 말이 없어서 되잡히지 않아요.";
        else s = san + "로 상대 " + cn + "(" + cv + "점)" + pb(cn, "을", "를") + " 잡아요. 상대가 " + rob(f.recapName || "말") + " 되잡아도 나는 " + mine + pb(mine, "을", "를") + " 내주는 것이라 " + f.gain + "점 이득이에요.";
      } else {
        s = san + "로 " + f.to + "의 상대 폰을 잡아요.";
        if (!f.recap) s += " 그 폰을 지켜 주는 상대 말은 없어요.";
      }
      if (f.mateThreat.length) s += " 다음 수 " + f.mateThreat[0] + " 메이트도 함께 노려요.";
      else if (f.line) s += " 이어서 " + f.line[0] + "의 상대 " + KO2[f.line[1]] + "도 노려요.";
      out.push(s);
      if (f.defends) out.push("게다가 " + f.defends.sq + "의 내 " + KO2[f.defends.type] + "도 지켜 줘요.");
      return out;
    }
    if (f.check) {
      var s3 = san + "로 체크를 걸어요. 상대는 체크부터 받아야 해서 다른 수를 둘 수 없어요.";
      if (f.mateThreat.length) s3 += " 상대가 아무렇게나 받으면 다음 수 " + f.mateThreat[0] + " 메이트가 기다리고 있어요.";
      else if (f.line) s3 += " 상대가 체크를 받는 사이에 " + f.line[0] + "의 상대 " + KO2[f.line[1]] + pb(KO2[f.line[1]], "을", "를") + " 노릴 수 있어요.";
      out.push(s3);
      return out;
    }
    if (f.defends) {
      var d = f.defends, atk = "";
      var bm = parseMap(fen);
      var at = attackersOf(bm, opp(fen.split(" ")[1]), d.sq);
      if (at.length) {
        var ap = bm[at[0]];
        if (ap) atk = "상대 " + KO2[ap.toLowerCase()] + pb(KO2[ap.toLowerCase()], "이", "가") + " " + at[0] + "에서 ";
      }
      out.push(atk + "지금 " + d.sq + "의 내 " + KO2[d.type] + pb(KO2[d.type], "을", "를") + " 노리고 있었는데, " + san + pb(san, "은", "는") + " 그 말을 지켜 주는 수예요.");
      return out;
    }
    if (f.fork.length >= 2) {
      out.push(san + pb(san, "은", "는") + " " + f.fork[0][0] + "의 상대 " + KO2[f.fork[0][1]] + pb(KO2[f.fork[0][1]], "과", "와") + " " + f.fork[1][0] + "의 상대 " + KO2[f.fork[1][1]] + pb(KO2[f.fork[1][1]], "을", "를") + " 한꺼번에 노리는 포크예요. 둘 중 하나는 잃게 돼요.");
      return out;
    }
    if (f.promo) { out.push(san + "로 폰을 " + f.to + "에서 퀸으로 승격해요."); return out; }
    if (f.castle) { out.push(san + "로 킹을 " + f.to + "로 옮겨 안전하게 하고, 룩도 함께 꺼내요."); return out; }
    if (f.escape) {
      if (f.escape.type === "k") out.push(san + pb(san, "은", "는") + " 킹이 공격받고 있어서 " + f.to + "로 피해요.");
      else if (f.escape.type === "p") out.push(san + pb(san, "은", "는") + " 공격받던 폰을 앞으로 밀어 공격에서 벗어나요.");
      else out.push(san + pb(san, "은", "는") + " 공격받던 내 " + KO2[f.escape.type] + pb(KO2[f.escape.type], "을", "를") + " " + f.to + "로 옮겨 안전하게 해요.");
      return out;
    }
    if (f.line) {
      var guarded = true;
      var af2 = fenAfter(fen, f.uci);
      if (af2) { var mm = parseMap(af2), turn2 = af2.split(" ")[1]; guarded = attackersOf(mm, turn2, f.line[0]).length > 0; }
      var s4 = san + pb(san, "은", "는") + " " + f.line[0] + "의 상대 " + KO2[f.line[1]] + "(" + VAL2[f.line[1]] + "점)" + pb(KO2[f.line[1]], "을", "를") + " 노리는 수예요.";
      if (!guarded) s4 += " 그 말은 아무도 지켜 주지 않아서 다음 수에 잡을 수 있어요.";
      out.push(s4);
      return out;
    }
    if (f.inCheck) {
      var bm2 = parseMap(fen), us2 = fen.split(" ")[1], ks2 = kingSq(bm2, us2), by = "상대";
      Object.keys(bm2).some(function (sq2) {
        var p = bm2[sq2];
        if (!p) return false;
        var pw = (p === p.toUpperCase()) ? "w" : "b";
        if (pw === us2) return false;
        if (attacksOf(bm2, sq2).indexOf(ks2) >= 0) { by = KO2[p.toLowerCase()]; return true; }
        return false;
      });
      out.push(san + "로 " + by + "의 체크를 막아요.");
      return out;
    }
    if (f.kind === "k") { out.push(san + pb(san, "은", "는") + " 킹을 " + f.to + "로 옮겨 안전한 칸을 잡아요."); return out; }
    var bm3 = parseMap(fen), ks = kingSq(bm3, fen.split(" ")[1]);
    if (f.kind === "p" && ks && f.to[0] === ks[0]) { out.push(san + "로 킹 앞 " + ks[0] + "파일에 폰을 세워 킹을 가려 줘요."); return out; }
    if (ks && attackersOf(bm3, opp(fen.split(" ")[1]), f.to).length) {
      out.push(f.kind === "p" ? san + pb(san, "은", "는") + " 폰을 앞으로 밀어 그 칸부터 막아요."
                              : san + "로 " + f.to + " 칸을 먼저 차지해, 상대가 그 칸으로 들어오지 못하게 해요.");
    } else {
      out.push(san + pb(san, "은", "는") + " " + f.from + "의 내 " + mine + pb(mine, "을", "를") + " " + f.to + "로 옮겨 더 쓸모 있는 자리를 잡아요.");
    }
    return out;
  }
  function kingSq(map, us) {
    var out = null;
    Object.keys(map).forEach(function (s) { if (map[s] === (us === "w" ? "K" : "k")) out = s; });
    return out;
  }
  function playedPart(pf, f, blockers, loss, W, best) {
    if (!pf) return [];
    var san = pf.san;
    if (best && f && san === f.san) return ["실제 경기에서도 " + san + pb(san, "을", "를") + " 두었어요. 이 장면은 정확히 짚었어요."];
    if (pf.mates.length) {
      var m = pf.mates[0], moved = null;
      blockers.forEach(function (b) { if (b.sq === pf.from) moved = b; });
      if (moved && moved.mate === m)
        return ["실제로 둔 " + san + pb(san, "은", "는") + " " + moved.sq + "에 있던 " + KO2[moved.type] + pb(KO2[moved.type], "을", "를") + " 옮겨 버려서 가로막이가 사라졌어요. 그 틈에 상대는 " + m + " 메이트를 넣을 수 있게 됐어요."];
      return ["실제로 둔 " + san + pb(san, "은", "는") + " 상대의 " + m + " 메이트를 그대로 내줬어요."];
    }
    var hang = pf.hanging.filter(function (h) { return h.capSan; }).sort(function (a, b) { return b.v - a.v; })[0];
    if (hang && hang.v >= 3) {
      var atk = hang.capBy ? "상대 " + KO2[hang.capBy] + pb(KO2[hang.capBy], "이", "가") + " " + hang.capSan + "로 " : "";
      return ["실제로 둔 " + san + pb(san, "은", "는") + " " + hang.sq + "의 내 " + KO2[hang.type] + pb(KO2[hang.type], "을", "를") + " 그대로 두어서, " + atk + "잡을 수 있었어요."];
    }
    if (f && f.cap && W && W[1] && W[1].slice(0, 2) === f.to)
      return ["실제로 둔 " + san + pb(san, "은", "는") + " 두는 사이에 " + f.to + "의 상대 " + KO2[f.cap] + pb(KO2[f.cap], "이", "가") + " 다른 칸으로 도망가 버렸어요."];
    if (loss >= 150) return ["실제로 둔 " + san + pb(san, "은", "는") + " 이 장면에서 " + Math.round(loss / 100) + "점을 잃는 수였어요."];
    if (loss >= 60) return ["실제로 둔 " + san + pb(san, "은", "는") + " 조금 손해였어요."];
    return ["실제로 둔 " + san + "도 나쁘지 않았지만, " + (f ? f.san : "정답 수") + "가 더 정확했어요."];
  }

  /* o = {fen, best, played, adv:{cp,mate}, loss, W} — adv 는 정답 수를 둔 뒤 내 쪽 평가 */
  function explainFromPosition(o) {
    var fen = o.fen, best = o.best, played = o.played || null;
    if (!fen || !best) return null;
    var f = bestFacts(fen, best);
    if (!f) return null;
    f.uci = best;
    var blockers = blockedMates(fen, fen.split(" ")[1]);
    var oppThreat = [];
    if (!f.inCheck) oppThreat = threatMates(fen);
    var pf = played ? playedFacts(fen, played) : null;
    var s1 = bestPart(f, blockers, oppThreat, fen);
    var s2 = f.mate ? "" : advText(o.adv || null);
    var s3 = playedPart(pf, f, blockers, o.loss || 0, o.W || null, best);
    var all = s1.concat(s2 ? [s2] : [], s3);
    if (all.length > 4) all = all.slice(0, 3).concat([all[all.length - 1]]);
    var text = all.join(" ").replace(/\s+/g, " ").trim();
    return text || null;
  }

  /* ---------- 캐시 · 생성 ---------- */
  var expBusy = {}, expQueue = Promise.resolve();
  function pzKey(pz) { return String(pz && pz.f) + "|" + String(pz && pz.L && pz.L[0] && pz.L[0][0]); }
  function advOf(r, turn) {
    if (!r) return null;
    if (r.mate !== null && r.mate !== undefined) return { mate: turn === "w" ? r.mate : -r.mate, cp: null };
    if (r.cp === null || r.cp === undefined) return null;
    return { cp: turn === "w" ? r.cp : -r.cp, mate: null };
  }

  function explainNow(pz) {
    var fen = pz.f, best = pz.L && pz.L[0] && pz.L[0][0], played = pz.W && pz.W[0];
    if (!fen || !best) return Promise.resolve(null);
    var turn = fen.split(" ")[1];
    var chain = go(fen, 600);
    if (played) {
      var pf = fenAfter(fen, played);
      if (pf) chain = chain.then(function (a1) {
        return go(pf, 400).then(function (a3) {
          var us = advOf(a1, turn), them = advOf(a3, opp(turn));
          var loss = 0;
          if (us && them && us.cp !== null && them.cp !== null) loss = us.cp + them.cp;
          return { adv: us, loss: loss };
        });
      });
    } else {
      chain = chain.then(function (a1) { return { adv: advOf(a1, turn), loss: 0 }; });
    }
    return chain.then(function (x) {
      var t = explainFromPosition({ fen: fen, best: best, played: played, adv: x.adv, loss: x.loss, W: pz.W || null });
      if (t) return t;
      return go(fen, 600).then(function (a) {
        if (!a || !a.best) return null;
        return explainFromPosition({ fen: fen, best: a.best, played: played, adv: advOf(a, turn), loss: x.loss, W: pz.W || null });
      });
    });
  }

  function explain(pz) {
    if (!pz || !pz.f) return Promise.resolve(null);
    if (pz.explain && pz.explain.w) return Promise.resolve(pz.explain.w);
    var key = pzKey(pz);
    if (expBusy[key]) return expBusy[key];
    var pr = expQueue = expQueue.then(function () {
      if (busy) return null;
      return boot().then(function () {
        return explainNow(pz);
      }).then(function (t) {
        if (t) {
          pz.explain = { w: t, v: (pz.explain && pz.explain.v) || "", t: (pz.explain && pz.explain.t) || [] };
          var gs = app().games;
          for (var i = 0; i < gs.length; i++) if ((gs[i].P || []).indexOf(pz) >= 0) { saveAll(); break; }
        }
        return t;
      }).catch(function (e) { log("explain fail: " + (e && e.message)); return null; });
    }).then(function (v) { delete expBusy[key]; return v; });
    expBusy[key] = pr;
    return pr;
  }

  function prefill() {
    if (busy) return;
    var gs = app().games || [], todo = [];
    for (var i = 0; i < gs.length && todo.length < 4; i++) {
      var P = gs[i].P || [];
      for (var j = 0; j < P.length && todo.length < 4; j++) if (!(P[j].explain && P[j].explain.w)) todo.push(P[j]);
    }
    if (!todo.length) return;
    boot().then(function () {
      return todo.reduce(function (ch, pz) { return ch.then(function () { return explain(pz); }); }, Promise.resolve());
    }).catch(function () { });
  }

  /* ---------- 갱신 실행 ---------- */
  function run() {
    if (busy) return Promise.resolve();
    try { var lg = $("ctLog"); if (lg) lg.textContent = ""; } catch (e) {}
    var btn = $("ctBtn");
    busy = true;
    if (btn) { btn.disabled = true; btn.classList.add("spin"); }

    var data = app().data;
    var seenAll = loadJSON(KEY_SEEN, {});
    var added = 0, skipped = 0, failed = 0;
    var perPlayer = {}, firstWithNew = null;

    status("체스닷컴에서 새 경기를 확인하는 중…", true);
    var engineP = boot();

    var chain = Promise.resolve();
    PL.forEach(function (pl) {
      chain = chain.then(function () {
        return latestMonth(pl.user).then(function (m) {
          if (!seenAll[pl.k]) seenAll[pl.k] = {};
          log("player " + pl.k + ": api " + m.games.length + " games (" + (m.url || "-") + ")");
          var fresh = pickNew(pl.k, m.games, seenAll[pl.k], seenAll[pl.k]);
          log("  fresh " + fresh.length);
          if (fresh.length > MAXNEW) {
            skipped += fresh.length - MAXNEW;
            fresh = fresh.slice(fresh.length - MAXNEW);
          }
          var list = fresh.slice().reverse(); // 최신 경기부터 분석
          var done = [];
          var pchain = Promise.resolve();
          list.forEach(function (g) {
            pchain = pchain.then(function () {
              var color = myColor(g, pl.user);
              var meta = {
                pl: pl, color: color,
                me: color === "w" ? g.white : g.black,
                opp: color === "w" ? g.black : g.white,
                oppName: ((color === "w" ? g.black : g.white) || {}).username || "?",
                tc: tcName(g), end: g.end_time, url: g.url
              };
              status(pl.nm + " · " + meta.tc + " vs " + meta.oppName + " 분석 중…", true);
              return engineP.then(function () {
                return analyse(g, meta, function (i, n) {
                  status(pl.nm + " 분석 중 " + i + "/" + n + " …", true);
                });
              }).then(function (out) {
                if (!out || !out.puzzles.length) { failed++; log("no puzzles: " + meta.oppName); return; }
                done.push({ meta: meta, out: out, end: meta.end });
              });
            });
          });
          // 날짜 순으로 id를 매겨 최신 경기가 가장 큰 번호를 갖게 한다
          return pchain.then(function () {
            done.sort(function (a, b) { return a.end - b.end; });
            done.forEach(function (d) {
              var obj = gameObj(d.meta, d.out.puzzles, d.out.plies, d.out.mate);
              var arr = [obj].concat(data[pl.k] || []);
              data[pl.k] = arr.slice(0, MAXG);
              seenAll[pl.k][d.end] = 1;
              added++;
              log("added " + pl.nm + " #" + obj.id + " " + obj.P.length + " puzzles");
            });
            if (done.length) {
              perPlayer[pl.k] = done.length;
              if (!firstWithNew) firstWithNew = pl.k;
              saveAll();
              try { app().rerender(); } catch (e) {}
            }
          });
        }).catch(function (e) {
          console.warn("[체스삼총사] " + pl.user + " 확인 실패", e);
          log("player fail " + pl.user + ": " + (e && e.message));
          failed++;
        });
      });
    });

    return chain.then(function () {
      saveJSON(KEY_SEEN, seenAll);
      if (added) {
        // 새 경기가 들어온 선수 화면으로 바꿔 준다
        try {
          var own = app().own;
          if (firstWithNew && !perPlayer[own] && app().select) app().select(firstWithNew);
        } catch (e) {}
        status("새 경기 " + added + "건 추가됨" + (skipped ? " · " + skipped + "건은 다음에" : ""), false);
      } else if (failed) {
        status("새 경기를 분석하지 못했어요. 다시 시도해 주세요.", false);
      } else {
        status("최신 상태예요", false);
      }
    }).catch(function (e) {
      console.warn("[체스삼총사] 갱신 실패", e);
      status("갱신하지 못했어요. 잠시 뒤 다시 시도해 주세요.", false);
    }).then(function () {
      busy = false;
      if (btn) { btn.disabled = false; btn.classList.remove("spin"); }
    });
  }

  function saveAll() {
    saveJSON(KEY_GAMES, app().data);
  }

  /* ---------- 저장된 갱신분 복원 ---------- */
  function boardKey(fen) { return String(fen || "").split(" ").slice(0, 4).join(" "); }
  function explainIndex() {
    var idx = {}, d = app().data || {};
    Object.keys(d).forEach(function (k) {
      (d[k] || []).forEach(function (g) {
        (g.P || []).forEach(function (pz) {
          var b = pz && pz.L && pz.L[0] && pz.L[0][0];
          if (pz && pz.explain && pz.explain.w && b) idx[boardKey(pz.f) + "|" + b] = pz.explain;
        });
      });
    });
    return idx;
  }
  /* 저장된(구형) 경기의 퍼즐에 해설이 없으면 정적 데이터 것으로 채운다 */
  function fillExplain(games, idx) {
    var filled = 0;
    (games || []).forEach(function (g) {
      (g.P || []).forEach(function (pz) {
        if (!pz || !pz.f) return;
        var b = pz.L && pz.L[0] && pz.L[0][0];
        var hit = b ? idx[boardKey(pz.f) + "|" + b] : null;
        if (hit && (!pz.explain || pz.explain.w !== hit.w)) { pz.explain = hit; filled++; }
      });
    });
    return filled;
  }
  function restore() {
    var saved = loadJSON(KEY_GAMES, null);
    if (!saved) return 0;
    var idx = explainIndex();
    var n = 0, all = [];
    PL.forEach(function (pl) {
      var arr = saved[pl.k];
      if (!Array.isArray(arr) || !arr.length) return;
      fillExplain(arr, idx);
      all = all.concat(arr);
      var have = {};
      (app().data[pl.k] || []).forEach(function (g) { have[g.id] = 1; });
      var add = arr.filter(function (g) { return g && g.P && g.P.length && !have[g.id]; });
      if (add.length) {
        app().data[pl.k] = add.concat(app().data[pl.k] || [])
          .sort(function (a, b) { return b.id - a.id; }).slice(0, MAXG);
        n += add.length;
      }
    });
    var miss = 0;
    all.forEach(function (g) { (g.P || []).forEach(function (pz) { if (pz && !(pz.explain && pz.explain.w)) miss++; }); });
    if (miss) log("해설 없는 저장 퍼즐 " + miss + "개 — 화면에서 만들 예정");
    pendingCount = miss;
    return n;
  }
  var pendingCount = 0;

  function init() {
    var btn = $("ctBtn");
    if (btn) btn.addEventListener("click", run);
    try {
      if (restore()) app().rerender();
    } catch (e) { console.warn("[체스삼총사] 저장분 복원 실패", e); }
    // 해설 없는 저장 퍼즐은 잠시 뒤 조용히 만들어 둔다(해설 버튼을 누르면 바로 뜨도록)
    if (pendingCount) setTimeout(function () { try { prefill(); } catch (e) { } }, 3500);
    // 화면 오류 수집(검증용)
    window.__ctErrors = [];
    window.addEventListener("error", function (e) {
      window.__ctErrors.push(String((e && e.message) || e));
    });
    window.addEventListener("unhandledrejection", function (e) {
      window.__ctErrors.push("rejection: " + String((e && e.reason && e.reason.message) || (e && e.reason) || ""));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.CTRefresh = { run: run, restore: restore, status: status, log: log, explain: explain, prefill: prefill };
})();
