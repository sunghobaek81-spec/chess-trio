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
    var c = new Chess(fen);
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
    var why1;
    if (feat.mate) why1 = bestSan + "는 체크메이트예요. 상대 킹이 갈 수 있는 칸을 모두 막았어요.";
    else if (feat.cap && PVAL[feat.cap.type] >= 3) why1 = bestSan + "는 상대 " + PNAME[feat.cap.type] + part(PNAME[feat.cap.type], "을", "를") + " 잡는 수예요.";
    else if (feat.check) why1 = bestSan + "는 체크를 걸어 상대가 응수하도록 만드는 수예요.";
    else if (feat.promo) why1 = bestSan + "는 폰을 퀸으로 승격하는 수예요.";
    else why1 = bestSan + "는 이 장면에서 가장 좋은 수예요.";
    var why2 = good ? "실제 경기에서도 " + p.san + "를 두어 잘 풀었어요." : xText;
    var explain = { w: why1 + " " + why2, v: pvText, t: [titleFor(feat, x.loss)] };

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
  function restore() {
    var saved = loadJSON(KEY_GAMES, null);
    if (!saved) return 0;
    var n = 0;
    PL.forEach(function (pl) {
      var arr = saved[pl.k];
      if (!Array.isArray(arr) || !arr.length) return;
      var have = {};
      (app().data[pl.k] || []).forEach(function (g) { have[g.id] = 1; });
      var add = arr.filter(function (g) { return g && g.P && g.P.length && !have[g.id]; });
      if (add.length) {
        app().data[pl.k] = add.concat(app().data[pl.k] || [])
          .sort(function (a, b) { return b.id - a.id; }).slice(0, MAXG);
        n += add.length;
      }
    });
    return n;
  }

  function init() {
    var btn = $("ctBtn");
    if (btn) btn.addEventListener("click", run);
    try {
      if (restore()) app().rerender();
    } catch (e) { console.warn("[체스삼총사] 저장분 복원 실패", e); }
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

  window.CTRefresh = { run: run, restore: restore, status: status, log: log };
})();
