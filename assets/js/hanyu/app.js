/* Chinesisch für den Alltag – single-page learning app.
   Vanilla JS, no dependencies, no network requests. Content comes from window.HANYU_DATA
   (data-alltag.js, data-unterwegs.js, data-extras.js). Pure helpers are exported for node tests. */
(function (global) {
  "use strict";

  /* =====================================================================
     Pure helpers (no DOM)
     ===================================================================== */

  var MARKED = {
    a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ",
    A: "ĀÁǍÀ", E: "ĒÉĚÈ", I: "ĪÍǏÌ", O: "ŌÓǑÒ", U: "ŪÚǓÙ", "Ü": "ǕǗǙǛ"
  };
  var TONE_MAP = {};
  Object.keys(MARKED).forEach(function (base) {
    for (var t = 0; t < 4; t++) TONE_MAP[MARKED[base].charAt(t)] = [base, t + 1];
  });

  function nfc(s) {
    s = String(s == null ? "" : s);
    try { if (s.normalize) s = s.normalize("NFC"); } catch (e) { /* ignore */ }
    return s;
  }

  /* Remove tone marks, keep ü. */
  function stripTones(s) {
    s = nfc(s);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var m = TONE_MAP[s.charAt(i)];
      out += m ? m[0] : s.charAt(i);
    }
    return out;
  }

  /* Tone of a syllable from its diacritic: 1–4, 0 = neutral / unmarked. */
  function toneOf(s) {
    s = nfc(s);
    for (var i = 0; i < s.length; i++) {
      var m = TONE_MAP[s.charAt(i)];
      if (m) return m[1];
    }
    return 0;
  }

  /* Put tone `tone` (1–4) on a syllable. Rule: a or e if present; o in "ou"; else last vowel. */
  function placeTone(syl, tone) {
    var s = stripTones(syl).replace(/v/g, "ü").replace(/V/g, "Ü");
    if (!(tone >= 1 && tone <= 4)) return s;
    var lower = s.toLowerCase();
    var i = lower.indexOf("a");
    if (i < 0) i = lower.indexOf("e");
    if (i < 0) i = lower.indexOf("ou");
    if (i < 0) {
      for (var j = lower.length - 1; j >= 0; j--) {
        if ("aeiouü".indexOf(lower.charAt(j)) >= 0) { i = j; break; }
      }
    }
    if (i < 0) return s;
    var ch = s.charAt(i);
    if (!MARKED[ch]) return s;
    return s.slice(0, i) + MARKED[ch].charAt(tone - 1) + s.slice(i + 1);
  }

  function toneVariants(syl) {
    return [1, 2, 3, 4].map(function (t) { return placeTone(syl, t); });
  }

  var SYLLABLES = {};
  ("a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng " +
   "cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu " +
   "cuan cui cun cuo da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e " +
   "ei en eng er fa fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang " +
   "gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao " +
   "jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun " +
   "kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lü lüe ma " +
   "mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni " +
   "nian niang niao nie nin ning niu nong nou nu nuan nuo nü nüe o ou pa pai pan pang pao pei pen peng pi pian piao " +
   "pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri " +
   "rong rou ru rua ruan rui run ruo sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi " +
   "shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ta tai tan tang tao te teng ti tian " +
   "tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing " +
   "xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen " +
   "zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong " +
   "zou zu zuan zui zun zuo m n ng hm").split(" ").forEach(function (s) { SYLLABLES[s] = true; });

  function plainSyl(piece) {
    return stripTones(piece).toLowerCase().replace(/v/g, "ü");
  }

  function markCount(piece) {
    var n = 0;
    for (var i = 0; i < piece.length; i++) if (TONE_MAP[piece.charAt(i)]) n++;
    return n;
  }

  /* Split one pinyin word (letters only) into syllables; null if impossible. */
  function segmentWord(word) {
    word = nfc(word);
    var n = word.length, fail = {};
    function seg(i) {
      if (i === n) return [];
      if (fail[i]) return null;
      for (var L = Math.min(7, n - i); L >= 1; L--) {
        var piece = word.substr(i, L);
        if (markCount(piece) > 1) continue;
        var p = plainSyl(piece);
        var ok = SYLLABLES[p] && p !== "m" && p !== "n" && p !== "ng" && p !== "hm";
        if (!ok && i + L === n && p.length > 1 && p.charAt(p.length - 1) === "r" && SYLLABLES[p.slice(0, -1)]) ok = true; /* erhua */
        if (!ok) continue;
        if (i + L < n && "aeiouü".indexOf(plainSyl(word.charAt(i + L))) >= 0) continue; /* next syllable cannot start with a vowel */
        var rest = seg(i + L);
        if (rest) return [piece].concat(rest);
      }
      fail[i] = true;
      return null;
    }
    if (!n) return [];
    var whole = plainSyl(word);
    if (SYLLABLES[whole]) return [word]; /* interjections like m, n, hm */
    return seg(0);
  }

  /* Tokenise a pinyin string into [{text, tone}] where tone is 0–4 for syllables, null for other text. */
  function pinyinTokens(text) {
    text = nfc(text);
    var out = [];
    var re = /[A-Za-z\u00C0-\u024F]+/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), tone: null });
      var parts = segmentWord(m[0]);
      if (parts) parts.forEach(function (p) { out.push({ text: p, tone: toneOf(p) }); });
      else out.push({ text: m[0], tone: null });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), tone: null });
    return out;
  }

  function syllableCount(py) {
    var n = 0;
    pinyinTokens(py).forEach(function (t) { if (t.tone !== null) n++; });
    return n;
  }

  /* Search normaliser: lowercase, no diacritics (tone marks, umlauts), ü/v -> u, ß -> ss,
     only a–z, 0–9 and CJK kept (so spaces and punctuation are ignored). */
  function normalize(s) {
    s = stripTones(String(s == null ? "" : s)).toLowerCase().replace(/ß/g, "ss");
    try { if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { /* ignore */ }
    s = s.replace(/[üû]/g, "u").replace(/[äâà]/g, "a").replace(/[öô]/g, "o").replace(/v/g, "u");
    return s.replace(/[^a-z0-9\u3400-\u9fff\uf900-\ufaff]/g, "");
  }

  /* Integer 0–9999 -> { zh, py } (Mandarin reading rules, see brief). */
  var DIGIT_ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  var DIGIT_PY = ["líng", "yī", "èr", "sān", "sì", "wǔ", "liù", "qī", "bā", "jiǔ"];
  function numberToChinese(n) {
    if (typeof n === "string") { if (!/^\s*\d+\s*$/.test(n)) return null; n = parseInt(n, 10); }
    if (typeof n !== "number" || !isFinite(n) || n < 0 || n > 9999 || Math.floor(n) !== n) return null;
    if (n === 0) return { zh: "零", py: "líng" };
    var units = [["千", "qiān"], ["百", "bǎi"], ["十", "shí"], ["", ""]];
    var digits = [Math.floor(n / 1000), Math.floor(n / 100) % 10, Math.floor(n / 10) % 10, n % 10];
    var zh = [], py = [], started = false, zero = false;
    for (var i = 0; i < 4; i++) {
      var d = digits[i];
      if (d === 0) { if (started) zero = true; continue; }
      if (zero) { zh.push("零"); py.push("líng"); zero = false; }
      if (i === 2 && d === 1 && !started) {
        /* 10–19: plain 十 */
      } else if (i === 0 && d === 2) {
        zh.push("两"); py.push("liǎng");
      } else if (d === 1 && (i === 0 || i === 1)) {
        zh.push("一"); py.push("yì");
      } else {
        zh.push(DIGIT_ZH[d]); py.push(DIGIT_PY[d]);
      }
      if (units[i][0]) { zh.push(units[i][0]); py.push(units[i][1]); }
      started = true;
    }
    return { zh: zh.join(""), py: py.join(" ") };
  }

  /* Leitner scheduling: 5 boxes, intervals in days. */
  var INTERVALS = [0, 1, 3, 7, 21];
  function dayNumber(date) {
    date = date || new Date();
    return Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
  }
  function leitnerNext(rec, correct, today) {
    var box = rec && rec.b >= 1 && rec.b <= 5 ? rec.b : 1;
    box = correct ? Math.min(5, box + 1) : 1;
    return { b: box, d: today + INTERVALS[box - 1] };
  }
  function isDue(rec, today) {
    return !!rec && typeof rec.d === "number" && rec.d <= today;
  }

  function stripPunct(s) {
    return String(s || "").replace(/[\s，。？！、,.?!；;：:“”"'‘’（）()《》〈〉…—\-·~～]/g, "");
  }

  /* ---------- typed answers (flashcards German -> Chinese) ---------- */

  var CJK_CHAR = /[\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  var KEY_DROP = /[^0-9a-z\u00c0-\u024f\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
  function hasCJK(s) { return CJK_CHAR.test(String(s == null ? "" : s)); }
  function nfkc(s) {
    s = String(s == null ? "" : s);
    try { if (s.normalize) s = s.normalize("NFKC"); } catch (e) { /* ignore */ }
    return s;
  }
  /* Comparison key of a written answer: compatibility forms folded (full-width letters/digits -> ASCII),
     Latin lowercased, whitespace and every punctuation mark (Chinese, Western, full-width) dropped. */
  function answerKey(s) {
    /* 〇 and 零 are the same zero (years: 二〇二六年 / 二零二六年) */
    return nfkc(s).toLowerCase().replace(KEY_DROP, "").replace(/\u3007/g, "\u96f6");
  }
  /* Same, but remembers for every key character which original character it came from. */
  function keyChars(s) {
    s = nfc(s);
    var key = [], from = [];
    for (var i = 0; i < s.length; i++) {
      var k = answerKey(s.charAt(i));
      for (var j = 0; j < k.length; j++) { key.push(k.charAt(j)); from.push(i); }
    }
    return { text: s, key: key, from: from };
  }

  /* Edit script between a (answer) and b (expected), from a longest common subsequence.
     ops: {op:"eq",a,b,ai,bi} | {op:"sub",a,b,ai,bi} | {op:"extra",a,ai} | {op:"missing",b,bi};
     within a block of differences, substitutions are paired first. */
  function diffSeq(a, b) {
    var n = a.length, m = b.length, L = [], i, j;
    for (i = 0; i <= n; i++) { L.push([]); for (j = 0; j <= m; j++) L[i].push(0); }
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    var raw = [];
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { raw.push({ op: "eq", a: a[i], b: b[j], ai: i, bi: j }); i++; j++; }
      else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) { raw.push({ op: "extra", a: a[i], ai: i }); i++; }
      else { raw.push({ op: "missing", b: b[j], bi: j }); j++; }
    }
    var ops = [], counts = { eq: 0, sub: 0, extra: 0, missing: 0 }, k = 0;
    while (k < raw.length) {
      if (raw[k].op === "eq") { ops.push(raw[k]); counts.eq++; k++; continue; }
      var ex = [], mi = [];
      while (k < raw.length && raw[k].op !== "eq") { (raw[k].op === "extra" ? ex : mi).push(raw[k]); k++; }
      var p = Math.min(ex.length, mi.length), q;
      for (q = 0; q < p; q++) { ops.push({ op: "sub", a: ex[q].a, b: mi[q].b, ai: ex[q].ai, bi: mi[q].bi }); counts.sub++; }
      for (q = p; q < ex.length; q++) { ops.push(ex[q]); counts.extra++; }
      for (q = p; q < mi.length; q++) { ops.push(mi[q]); counts.missing++; }
    }
    counts.errors = counts.sub + counts.extra + counts.missing;
    return { ops: ops, counts: counts };
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function diffSummary(c, one, many) {
    var parts = [];
    if (c.sub) parts.push(plural(c.sub, one, many) + " falsch");
    if (c.extra) parts.push(plural(c.extra, one, many) + " zu viel");
    if (c.missing) parts.push(c.missing === 1 ? "1 fehlt" : c.missing + " fehlen");
    return parts.join(", ");
  }

  /* Hanzi answer against the phrase's zh. */
  function checkHanzi(input, zh) {
    var a = answerKey(input).split(""), exp = keyChars(zh);
    if (!a.length) return { empty: true, mode: "hanzi" };
    var d = diffSeq(a, exp.key), c = d.counts;
    var verdict = !c.errors ? "correct" : c.errors <= Math.max(1, Math.floor(exp.key.length / 5)) ? "close" : "wrong";
    return {
      empty: false, mode: "hanzi", verdict: verdict, ok: verdict === "correct",
      ops: d.ops, counts: c, expected: exp, summary: c.errors ? diffSummary(c, "Zeichen", "Zeichen") : ""
    };
  }

  /* Pinyin input: u: and v stand for ü; the "ɑ"/"ɡ" some IMEs produce count as a/g; full-width folded. */
  function pinyinPrep(s) {
    s = String(s == null ? "" : s).replace(/\u0251/g, "a").replace(/\u0261/g, "g");
    s = nfkc(s);
    return s.replace(/u:/g, "ü").replace(/U:/g, "Ü").replace(/v/g, "ü").replace(/V/g, "Ü");
  }
  /* Scan pinyin into plain lowercase letters (a–z, ü) plus tone information per letter index
     (tone marks on a letter, tone digits 1–5/0 after a letter; 5 and 0 = neutral), and letter runs. */
  function pinyinScan(s) {
    s = pinyinPrep(s);
    var letters = "", tone = [], runs = [], run = null, toneInfo = false, prevLetter = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i), m = TONE_MAP[c], base = (m ? m[0] : c).toLowerCase();
      if (/[a-zü]/.test(base)) {
        if (!run) { run = { text: "", start: letters.length }; runs.push(run); }
        run.text += c;
        letters += base;
        tone.push(m ? m[1] : null);
        if (m) toneInfo = true;
        prevLetter = true;
      } else {
        if (/[0-5]/.test(c) && prevLetter) {
          var t = c === "5" || c === "0" ? 0 : +c;
          if (tone[letters.length - 1] === null) tone[letters.length - 1] = { digit: t };
          else if (typeof tone[letters.length - 1] === "number") tone[letters.length - 1] = { digit: t, mark: tone[letters.length - 1] };
          toneInfo = true;
        }
        if (run) { run.end = letters.length; run = null; }
        prevLetter = false;
      }
    }
    if (run) run.end = letters.length;
    return { letters: letters, tone: tone, runs: runs, toneInfo: toneInfo };
  }
  /* Tone the learner gave for letters [st, en): a tone mark wins over a digit; null if none. */
  function toneIn(scan, st, en) {
    var digit = null;
    for (var i = st; i < en; i++) {
      var t = scan.tone[i];
      if (typeof t === "number") return t;
      if (t && typeof t === "object") { if (typeof t.mark === "number") return t.mark; digit = t.digit; }
    }
    return digit;
  }
  /* Expected syllables of a pinyin string: [{text, key, tone (0–4, null = not a syllable / not checked), erhua}] */
  function pinyinUnits(py) {
    var scan = pinyinScan(py), units = [];
    scan.runs.forEach(function (r) {
      var parts = segmentWord(r.text);
      if (!parts) { units.push({ text: r.text, key: scan.letters.slice(r.start, r.end), tone: null, erhua: false }); return; }
      parts.forEach(function (p) {
        var key = plainSyl(p);
        var erhua = key.length > 1 && key !== "er" && key.charAt(key.length - 1) === "r" && !SYLLABLES[key] && !!SYLLABLES[key.slice(0, -1)];
        units.push({ text: p, key: key, tone: toneOf(p), erhua: erhua });
      });
    });
    return units;
  }
  /* Mark syllables of 一 / 不 so that their citation tone is accepted besides the sandhi tone written in py. */
  function sandhiTolerance(units, zh) {
    var chars = String(zh || "").split("").filter(function (c) { return CJK_CHAR.test(c); }), ci = 0, ok = true;
    var map = units.map(function (u) {
      if (u.tone === null) return null;
      var c = chars[ci++];
      if (c === undefined) { ok = false; return null; }
      if (u.erhua && chars[ci] === "儿") ci++;
      return c;
    });
    if (!ok || ci !== chars.length) return units;
    return units.map(function (u, i) {
      var alt = map[i] === "一" ? 1 : map[i] === "不" ? 4 : null;
      return alt !== null && u.tone !== alt ? { text: u.text, key: u.key, tone: u.tone, erhua: u.erhua, alt: alt } : u;
    });
  }
  /* Spelling variant for erhua: nǎr may also be typed as na + er (nar3, na3r, na3 er). Dropping the r is
     not accepted, consistent with the hanzi check where a missing 儿 counts as a missing character. */
  function unitVariants(units) {
    var out = [[]];
    units.forEach(function (u) {
      var opts = [[u]];
      if (u.erhua) {
        var baseText = u.text.slice(0, -1), base = { text: baseText, key: u.key.slice(0, -1), tone: u.tone, erhua: false, alt: u.alt };
        opts.push([base, { text: "er", key: "er", tone: null, erhua: false }]);
      }
      var next = [];
      out.forEach(function (prefix) { opts.forEach(function (o) { if (next.length < 64) next.push(prefix.concat(o)); }); });
      out = next;
    });
    return out;
  }
  /* Learner syllables (for showing a wrong answer): every letter run segmented, unsegmentable runs kept whole. */
  function answerSyllables(scan) {
    var out = [];
    scan.runs.forEach(function (r) {
      var parts = segmentWord(r.text);
      if (!parts) parts = [r.text];
      var pos = r.start;
      parts.forEach(function (p) {
        var key = scan.letters.slice(pos, pos + p.length), t = toneIn(scan, pos, pos + p.length);
        out.push({ key: key, text: t === null ? p : placeTone(p, t) });
        pos += p.length;
      });
    });
    return out;
  }

  /* Pinyin answer against the phrase's py (zh optional: enables the 一/不 sandhi tolerance). */
  function checkPinyin(input, py, zh) {
    var scan = pinyinScan(input);
    if (!scan.letters) return { empty: true, mode: "pinyin" };
    var units = sandhiTolerance(pinyinUnits(py), zh);
    var variants = unitVariants(units), match = null;
    for (var v = 0; v < variants.length && !match; v++) {
      if (variants[v].map(function (u) { return u.key; }).join("") === scan.letters) match = variants[v];
    }
    if (match) {
      var pos = 0, toneErrors = [], shown = [];
      match.forEach(function (u, i) {
        var got = toneIn(scan, pos, pos + u.key.length);
        pos += u.key.length;
        var bad = false;
        if (scan.toneInfo && u.tone !== null) {
          var g = got === null ? 0 : got;
          bad = !(g === u.tone || (u.alt !== undefined && g === u.alt));
          if (bad) toneErrors.push({ index: i, expected: placeTone(u.key, u.tone), got: placeTone(u.key, g) });
        }
        shown.push({ text: u.tone === null ? u.text : placeTone(u.key, got === null ? 0 : got), bad: bad });
      });
      if (!scan.toneInfo) return { empty: false, mode: "pinyin", verdict: "correct", ok: true, tonesChecked: false, toneErrors: [], syllables: shown, summary: "Töne nicht geprüft." };
      if (!toneErrors.length) return { empty: false, mode: "pinyin", verdict: "correct", ok: true, tonesChecked: true, toneErrors: [], syllables: shown, summary: "Silben und Töne richtig." };
      return {
        empty: false, mode: "pinyin", verdict: "close", ok: false, tonesChecked: true, toneErrors: toneErrors, syllables: shown,
        summary: "Silben richtig, Töne an " + (toneErrors.length === 1 ? "1 Stelle" : toneErrors.length + " Stellen") + " falsch."
      };
    }
    var expLetters = units.map(function (u) { return u.key; }).join("");
    var letterDiff = diffSeq(scan.letters.split(""), expLetters.split(""));
    var mine = answerSyllables(scan);
    var d = diffSeq(mine.map(function (x) { return x.key; }), units.map(function (u) { return u.key; }));
    var close = letterDiff.counts.errors <= Math.max(1, Math.floor(expLetters.length / 8));
    d.ops.forEach(function (o) { if (o.ai !== undefined) o.text = mine[o.ai].text; });
    return {
      empty: false, mode: "pinyin", verdict: close ? "close" : "wrong", ok: false, tonesChecked: false, toneErrors: [],
      ops: d.ops, counts: d.counts, letterErrors: letterDiff.counts.errors,
      summary: d.counts.errors ? diffSummary(d.counts, "Silbe", "Silben") + "." : "Schreibweise weicht ab."
    };
  }

  /* Typed answer for a phrase {zh, py}: hanzi if the input contains Chinese characters, else pinyin. */
  function checkAnswer(input, phrase) {
    phrase = phrase || {};
    if (hasCJK(input)) return checkHanzi(input, phrase.zh || "");
    return checkPinyin(input, phrase.py || "", phrase.zh || "");
  }

  /* ---------- content normalisation (shared by the page and the audio pack build) ---------- */

  function str(v) { return typeof v === "string" ? v : (typeof v === "number" ? String(v) : ""); }
  function cleanItem(o) {
    return o && typeof o === "object" && typeof o.zh === "string" && o.zh
      ? { zh: o.zh, py: str(o.py), de: str(o.de) } : null;
  }
  function splitTpl(t) {
    var i = t.indexOf("{x}");
    return i < 0 ? [t, ""] : [t.slice(0, i), t.slice(i + 3)];
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  /* Satzbaukasten: pattern + filler -> the finished sentence. */
  function compose(pt, f) {
    var z = splitTpl(pt.zh), p = splitTpl(pt.py), d = splitTpl(pt.de);
    return {
      zh: z[0] + f.zh + z[1],
      py: p[0] + (p[0].trim() === "" ? cap(f.py) : f.py) + p[1],
      de: d[0] + (d[0].trim() === "" ? cap(f.de) : f.de) + d[1],
      parts: { zh: z, py: p, de: d, fpy: p[0].trim() === "" ? cap(f.py) : f.py, fde: d[0].trim() === "" ? cap(f.de) : f.de }
    };
  }

  /* window.HANYU_DATA -> what the page shows (defensive: broken entries are skipped). */
  function normalizeData(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    var scenarios = [], phrases = [], byId = {}, scenById = {};
    (Array.isArray(raw.scenarios) ? raw.scenarios : []).forEach(function (s) {
      if (!s || typeof s !== "object" || typeof s.id !== "string" || scenById[s.id]) return;
      var sc = {
        id: s.id, icon: str(s.icon), title: str(s.title) || s.id, zh: str(s.zh), py: str(s.py), intro: str(s.intro),
        phrases: [], dialog: null,
        tips: Array.isArray(s.tips) ? s.tips.filter(function (t) { return typeof t === "string" && t; }) : []
      };
      (Array.isArray(s.phrases) ? s.phrases : []).forEach(function (p, pi) {
        var c = cleanItem(p);
        if (!c) return;
        c.id = typeof p.id === "string" && p.id && !byId[p.id] ? p.id : s.id + "-x" + pi;
        c.lit = str(p.lit); c.note = str(p.note); c.scenario = sc;
        c.words = (Array.isArray(p.words) ? p.words : []).map(cleanItem).filter(Boolean);
        sc.phrases.push(c); phrases.push(c); byId[c.id] = c;
      });
      if (s.dialog && Array.isArray(s.dialog.lines)) {
        var lines = s.dialog.lines.map(function (l) {
          var c = cleanItem(l);
          if (c) c.who = str(l.who) || "A";
          return c;
        }).filter(Boolean);
        if (lines.length) sc.dialog = { title: str(s.dialog.title), lines: lines };
      }
      scenarios.push(sc); scenById[sc.id] = sc;
    });
    var patterns = (Array.isArray(raw.patterns) ? raw.patterns : []).filter(function (p) {
      return p && typeof p.zh === "string" && p.zh.indexOf("{x}") >= 0 && Array.isArray(p.fillers);
    }).map(function (p, i) {
      return {
        id: str(p.id) || "muster-" + i, title: str(p.title), zh: p.zh, py: str(p.py), de: str(p.de), explain: str(p.explain),
        fillers: p.fillers.map(cleanItem).filter(Boolean)
      };
    }).filter(function (p) { return p.fillers.length; });
    var pron = raw.pronunciation && typeof raw.pronunciation === "object" ? raw.pronunciation : null;
    return { scenarios: scenarios, phrases: phrases, byId: byId, scenById: scenById, patterns: patterns, pron: pron };
  }
  /* Pronunciation section, filtered exactly as viewPronunciation() renders it. */
  function pronParts(P) {
    if (!P || typeof P !== "object") return { tones: [], pairs: [], groups: [], rules: [] };
    return {
      tones: (Array.isArray(P.tones) ? P.tones : []).filter(function (t) { return t && typeof t === "object"; }),
      pairs: (Array.isArray(P.pairs) ? P.pairs : []).filter(function (p) { return p && cleanItem(p.a) && cleanItem(p.b); }),
      groups: (Array.isArray(P.sounds) ? P.sounds : []).filter(function (g) { return g && Array.isArray(g.items); }),
      rules: (Array.isArray(P.rules) ? P.rules : []).filter(function (r) { return r && typeof r === "object"; })
    };
  }

  /* Recorded audio: every text the page can pass to Speech.speak / Speech.sequence (exact strings).
     The number machine covers 0–9999; only 0–NUMBER_CLIPS are recorded, the rest uses speech synthesis. */
  var TEST_TEXT = "你好";
  var NUMBER_CLIPS = 100;
  function speechTexts(raw) {
    var d = normalizeData(raw), out = [], seen = {};
    function add(t) {
      if (typeof t !== "string" || !t || Object.prototype.hasOwnProperty.call(seen, t)) return;
      seen[t] = 1; out.push(t);
    }
    function addList(list) { (Array.isArray(list) ? list : []).forEach(function (x) { var c = cleanItem(x); if (c) add(c.zh); }); }
    add(TEST_TEXT);                                                        /* settings: "Ton testen" */
    d.scenarios.forEach(function (sc) {
      sc.phrases.forEach(function (p) {
        add(p.zh);                                                         /* phrase cards, quizzes, search */
        p.words.forEach(function (w) { add(w.zh); });                      /* word-by-word tiles */
      });
      if (sc.dialog) sc.dialog.lines.forEach(function (l) { add(l.zh); }); /* dialog bubbles + "Ganzen Dialog" */
      if (sc.id === "zahlen") for (var n = 0; n <= NUMBER_CLIPS; n++) add(numberToChinese(n).zh);
    });
    d.patterns.forEach(function (pt) { pt.fillers.forEach(function (f) { add(compose(pt, f).zh); }); });
    var pp = pronParts(d.pron);
    pp.tones.forEach(function (t) { var ex = cleanItem(t.example); if (ex) add(ex.zh); });   /* tone cards, "Alle Töne", tone quiz */
    pp.pairs.forEach(function (p) { add(cleanItem(p.a).zh); add(cleanItem(p.b).zh); });
    pp.groups.forEach(function (g) { g.items.forEach(function (it) { if (it && typeof it === "object") addList(it.examples); }); });
    pp.rules.forEach(function (r) { addList(r.examples); });
    return out;
  }

  /* Tone demonstrations are read clearly longer and slower than sentences ("careful" variant):
     the tone cards and "Alle Töne nacheinander", the tone pairs and the tone exercise. */
  var CAREFUL_PREFIX = "tone:";
  function toneTexts(raw) {
    var pp = pronParts(normalizeData(raw).pron), out = [], seen = {};
    function add(c) { if (c && !Object.prototype.hasOwnProperty.call(seen, c.zh)) { seen[c.zh] = 1; out.push(c.zh); } }
    pp.tones.forEach(function (t) { add(cleanItem(t.example)); });
    pp.pairs.forEach(function (p) { add(cleanItem(p.a)); add(cleanItem(p.b)); });
    return out;      /* the tone exercise draws its items from these two lists (toneItems) */
  }
  /* Key of a clip in the audio pack: the exact text, or CAREFUL_PREFIX + text for the careful variant. */
  function clipKey(text, careful) { return careful ? CAREFUL_PREFIX + text : text; }

  /* ---------- AI help (answers come from the Worker; never trusted blindly) ---------- */

  /* Pinyin from the model is shown only if it fits the characters mechanically: every syllable valid,
     one syllable per Chinese character (an erhua syllable may cover a following 儿). */
  function aiPinyinOk(zh, py) {
    if (typeof zh !== "string" || typeof py !== "string" || !py) return false;
    if (/[0-9]/.test(py)) return false;
    var chars = zh.split("").filter(function (c) { return CJK_CHAR.test(c); });
    if (!chars.length) return false;
    var units = pinyinUnits(py), ci = 0;
    if (!units.length) return false;
    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      if (u.tone === null) return false;
      if (ci >= chars.length) return false;
      ci++;
      if (u.erhua && chars[ci] === "儿") ci++;
    }
    return ci === chars.length;
  }

  function aiText(v, max) {
    if (typeof v !== "string") return "";
    v = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
    return v.length > max ? v.slice(0, max) : v;
  }
  /* Worker answer -> what the page renders, or null. */
  function aiCheckData(d) {
    if (!d || typeof d !== "object" || ["correct", "acceptable", "wrong"].indexOf(d.verdict) < 0) return null;
    var fb = aiText(d.feedback, 600);
    if (!fb) return null;
    var better = aiText(d.better, 120);
    return { verdict: d.verdict, feedback: fb, better: hasCJK(better) ? better : "", betterPy: hasCJK(better) ? aiText(d.betterPy, 320) : "" };
  }
  function aiExplainData(d) {
    if (!d || typeof d !== "object" || !Array.isArray(d.points)) return null;
    var summary = aiText(d.summary, 600);
    var points = d.points.map(function (x) { return aiText(x, 500); }).filter(Boolean).slice(0, 5);
    if (!summary || !points.length) return null;
    var examples = (Array.isArray(d.examples) ? d.examples : []).filter(function (e) { return e && typeof e === "object"; }).map(function (e) {
      return { zh: aiText(e.zh, 80), py: aiText(e.py, 240), de: aiText(e.de, 240) };
    }).filter(function (e) { return hasCJK(e.zh) && e.de; }).slice(0, 2);
    return { summary: summary, points: points, examples: examples };
  }
  /* Explanation cache { items: { key: { t, d } } }: add one entry, keep the newest `cap`. */
  var AI_CACHE_CAP = 60;
  function aiCacheKey(id, version) { return String(id) + "@" + String(version || ""); }
  function aiCacheAdd(cache, key, data, now, cap) {
    var items = cache && cache.items && typeof cache.items === "object" ? cache.items : {};
    var out = {};
    Object.keys(items).forEach(function (k) { var e = items[k]; if (e && typeof e.t === "number" && e.d) out[k] = e; });
    out[key] = { t: now, d: data };
    var keys = Object.keys(out).sort(function (a, b) { return out[b].t - out[a].t; });
    keys.slice(cap || AI_CACHE_CAP).forEach(function (k) { delete out[k]; });
    return { v: 1, items: out };
  }

  /* Role-play conversation ("Gespräch üben"): one Worker answer -> what the page renders, or null.
     first: the opening call (scene + task required, no feedback). */
  var CHAT_TURNS = 12, CHAT_INPUT_MAX = 200;
  function aiChatItem(o, max) {
    if (!o || typeof o !== "object") return null;
    var zh = aiText(o.zh, max), de = aiText(o.de, 240);
    if (!hasCJK(zh) || !de) return null;
    return { zh: zh, py: aiText(o.py, 280), de: de };
  }
  function aiChatData(d, first) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    var reply = aiChatItem(d.reply, 100);
    if (!reply) return null;
    var out = { scene: "", task: "", reply: reply, feedback: null, hints: [], done: false };
    if (first) {
      out.scene = aiText(d.scene, 320); out.task = aiText(d.task, 220);
      if (!out.scene || !out.task) return null;
    } else {
      var f = d.feedback;
      if (!f || typeof f !== "object" || typeof f.ok !== "boolean") return null;
      var better = aiText(f.better, 100);
      if (!hasCJK(better)) better = "";
      out.feedback = { ok: f.ok, note: aiText(f.note, 450), better: better, betterPy: better ? aiText(f.betterPy, 280) : "" };
      out.done = d.done === true;
    }
    if (!out.done && Array.isArray(d.hints)) {
      out.hints = d.hints.map(function (x) { return aiChatItem(x, 80); }).filter(Boolean).slice(0, 2);
    }
    return out;
  }

  var pure = {
    aiPinyinOk: aiPinyinOk, aiCheckData: aiCheckData, aiExplainData: aiExplainData, aiCacheKey: aiCacheKey, aiCacheAdd: aiCacheAdd,
    aiChatData: aiChatData, CHAT_TURNS: CHAT_TURNS,
    stripTones: stripTones, toneOf: toneOf, placeTone: placeTone, toneVariants: toneVariants,
    segmentWord: segmentWord, pinyinTokens: pinyinTokens, syllableCount: syllableCount,
    normalize: normalize, numberToChinese: numberToChinese, INTERVALS: INTERVALS,
    dayNumber: dayNumber, leitnerNext: leitnerNext, isDue: isDue, stripPunct: stripPunct,
    hasCJK: hasCJK, answerKey: answerKey, diffSeq: diffSeq, pinyinScan: pinyinScan, pinyinUnits: pinyinUnits,
    checkHanzi: checkHanzi, checkPinyin: checkPinyin, checkAnswer: checkAnswer,
    cleanItem: cleanItem, compose: compose, normalizeData: normalizeData, speechTexts: speechTexts,
    TEST_TEXT: TEST_TEXT, NUMBER_CLIPS: NUMBER_CLIPS, toneTexts: toneTexts, clipKey: clipKey, CAREFUL_PREFIX: CAREFUL_PREFIX
  };
  if (typeof module !== "undefined" && module.exports) module.exports = pure;
  if (typeof document === "undefined") return;

  /* =====================================================================
     App (DOM)
     ===================================================================== */

  var ROOT = document.getElementById("hanyu");
  if (!ROOT) return;
  global.HANYU = pure;

  var STORE_KEY = "hanyu.v1";
  var MODES = ["karteikarten", "auswahl", "hoeren", "satzbau", "toene"];
  var REDUCED = false;
  try { REDUCED = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* ignore */ }
  /* mouse + hardware keyboard: the flashcard answer field may take focus (touch devices: no, it would pop up the keyboard) */
  var FINE_POINTER = false;
  try { FINE_POINTER = !!(global.matchMedia && global.matchMedia("(hover: hover) and (pointer: fine)").matches); } catch (e) { /* ignore */ }

  /* ---------- small DOM helpers ---------- */
  function append(el, kids) {
    if (kids == null || kids === false) return el;
    if (Array.isArray(kids)) { kids.forEach(function (k) { append(el, k); }); return el; }
    if (typeof kids === "string" || typeof kids === "number") el.appendChild(document.createTextNode(String(kids)));
    else el.appendChild(kids);
    return el;
  }
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "hidden") el.hidden = true;
        else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? "" : String(v));
      });
    }
    return append(el, kids);
  }
  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); return el; }

  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  var ICONS = {
    play: [["path", { d: "M4 9.5v5h3.5l4.5 4V5.5l-4.5 4H4z", fill: "currentColor" }],
           ["path", { d: "M15.5 9a4 4 0 0 1 0 6", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }],
           ["path", { d: "M18 6.5a7.5 7.5 0 0 1 0 11", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }]],
    stop: [["rect", { x: "6.5", y: "6.5", width: "11", height: "11", rx: "2", fill: "currentColor" }]],
    star: [["path", { d: "M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z", fill: "currentColor", stroke: "currentColor", "stroke-width": "1.2", "stroke-linejoin": "round" }]],
    check: [["path", { d: "M5 12.5l4.5 4.5L19 7.5", fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round" }]],
    back: [["path", { d: "M14.5 5.5L8 12l6.5 6.5", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }]],
    search: [["circle", { cx: "10.5", cy: "10.5", r: "6", fill: "none", stroke: "currentColor", "stroke-width": "2" }],
             ["path", { d: "M15 15l5 5", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }]],
    /* tab bar + settings (outline icons) */
    chat: [["path", { d: "M4 5.5h16v10.5h-9.5L6 19.5V16H4z", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linejoin": "round" }]],
    blocks: [["rect", { x: "4", y: "4", width: "7", height: "7", rx: "1.5", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
             ["rect", { x: "13", y: "4", width: "7", height: "7", rx: "1.5", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
             ["rect", { x: "4", y: "13", width: "16", height: "7", rx: "1.5", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }]],
    cards: [["rect", { x: "4", y: "7.5", width: "12.5", height: "12.5", rx: "2", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
            ["path", { d: "M8 4h10.5A1.5 1.5 0 0 1 20 5.5V16", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" }],
            ["path", { d: "M7.5 14l2.2 2.2 3.8-4.4", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round" }]],
    sliders: [["path", { d: "M4 7.5h8M17 7.5h3M4 16.5h3M12 16.5h8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }],
              ["circle", { cx: "14.5", cy: "7.5", r: "2.3", fill: "none", stroke: "currentColor", "stroke-width": "2" }],
              ["circle", { cx: "9.5", cy: "16.5", r: "2.3", fill: "none", stroke: "currentColor", "stroke-width": "2" }]]
  };
  function icon(name) {
    var s = svgEl("svg", { viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true", focusable: "false", class: "hy-icon" });
    (ICONS[name] || []).forEach(function (d) { s.appendChild(svgEl(d[0], d[1])); });
    return s;
  }

  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------- data (defensive) ---------- */
  var RAW = global.HANYU_DATA || {};
  var DATA = normalizeData(RAW);
  var SCENARIOS = DATA.scenarios;
  var PHRASES = DATA.phrases;      /* flat list */
  var BY_ID = DATA.byId;           /* phrase id -> phrase */
  var SCEN_BY_ID = DATA.scenById;
  var PATTERNS = DATA.patterns;
  var PRON = DATA.pron;

  function wordsValid(p) {
    if (!p.words || p.words.length < 3) return false;
    return p.words.map(function (w) { return w.zh; }).join("") === stripPunct(p.zh);
  }

  /* ---------- state ---------- */
  function defaults() {
    return { settings: { pinyin: true, german: true, tones: false, slow: false, muteTip: false }, fav: {}, learned: {}, seen: {}, box: {}, last: null, fcDir: "de" };
  }
  function flagMap(o) {
    var r = {};
    if (o && typeof o === "object" && !Array.isArray(o)) Object.keys(o).forEach(function (k) { if (o[k]) r[k] = 1; });
    return r;
  }
  function loadState() {
    var st = defaults(), raw = null;
    try { raw = JSON.parse(global.localStorage.getItem(STORE_KEY) || "null"); } catch (e) { raw = null; }
    if (!raw || typeof raw !== "object") return st;
    if (raw.settings && typeof raw.settings === "object") {
      Object.keys(st.settings).forEach(function (k) {
        if (typeof raw.settings[k] === "boolean") st.settings[k] = raw.settings[k];
      });
      /* AI help: undefined = not asked yet, true / false = the learner's choice */
      if (typeof raw.settings.ai === "boolean") st.settings.ai = raw.settings.ai;
    }
    st.fav = flagMap(raw.fav); st.learned = flagMap(raw.learned); st.seen = flagMap(raw.seen);
    if (raw.box && typeof raw.box === "object") {
      Object.keys(raw.box).forEach(function (k) {
        var r = raw.box[k];
        if (r && r.b >= 1 && r.b <= 5 && Math.floor(r.b) === r.b && typeof r.d === "number" && isFinite(r.d)) st.box[k] = { b: r.b, d: r.d };
      });
    }
    if (typeof raw.last === "string") st.last = raw.last;
    if (raw.fcDir === "zh" || raw.fcDir === "de") st.fcDir = raw.fcDir;
    return st;
  }
  var state = loadState();
  function save() {
    try { global.localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* private mode etc. */ }
  }
  function today() { return dayNumber(new Date()); }
  function dueList() {
    var t = today();
    return PHRASES.filter(function (p) { return isDue(state.box[p.id], t); });
  }
  function learnedCount(list) {
    return list.reduce(function (n, p) { return n + (state.learned[p.id] ? 1 : 0); }, 0);
  }
  function review(p, correct, strict) {
    /* strict: flashcards always move the card; other modes only promote new/due cards. */
    if (!p || !p.id) return;
    var rec = state.box[p.id], t = today();
    if (correct) state.seen[p.id] = 1;
    if (strict || !correct || !rec || isDue(rec, t)) {
      var next = leitnerNext(rec, correct, t);
      state.box[p.id] = next;
      if (correct && next.b >= 3) state.learned[p.id] = 1;
    }
    save();
  }

  /* ---------- speech ---------- */
  var Speech = (function () {
    var synth = null;
    try { synth = global.speechSynthesis && typeof global.SpeechSynthesisUtterance === "function" ? global.speechSynthesis : null; } catch (e) { synth = null; }
    var voice = null, token = 0, activeBtn = null, seq = null, poll = null, voicesChecked = false;
    var voiceCount = 0, zhCount = 0;
    /* Mobile engines: keep the live utterance referenced (Safari garbage-collects it and then fires no events). */
    var current = null, curStarted = false, delayTimer = null, lastCancel = -1e9;
    var everStarted = false;          /* some utterance has really started on this page */
    var gestured = false;             /* the user has tapped/clicked at least once */
    var inGesture = false;            /* true while a tap/click is being dispatched */
    var unlockTried = false, unlockU = null, unlockDone = true, sessionSet = false;
    var RESTART_DELAY = 120, START_TIMEOUT = 4000, CAP = 20000;

    /* Recorded clips (audio pack from gate.js) on one shared <audio> element: the media channel is not
       silenced by the iOS ring/silent switch and needs no installed voice. Web Speech is the fallback. */
    var gate = global.HANYU_GATE && typeof global.HANYU_GATE.audio === "function" ? global.HANYU_GATE : null;
    var URLS = global.URL && typeof global.URL.createObjectURL === "function" ? global.URL : null;
    var el = null;
    if (gate && URLS && typeof global.Audio === "function") {
      try { el = new global.Audio(); el.preload = "auto"; } catch (e) { el = null; }
    }
    var pack = null, packState = el ? "loading" : "none";   /* none | loading | ready | missing */
    var packAsked = false, packWaiters = [], waitedOut = false;
    var clip = null, clipUrl = null, audioUnlocked = false, lastSource = "", lastClipError = "";
    var WAIT_PACK = 3000, PACK_DELAY = 800;
    var SEQ_GAP = 450, SEQ_GAP_CAREFUL = 700;   /* pause between items; tones stand on their own */

    function now() { return Date.now(); }

    function pickVoice() {
      if (!synth) return;
      var list = [];
      try { list = synth.getVoices() || []; } catch (e) { list = []; }
      var best = null, bestScore = -1, zh = 0;
      list.forEach(function (v) {
        var lang = String(v.lang || "").toLowerCase().replace(/_/g, "-");
        var name = String(v.name || "").toLowerCase();
        if (/^(zh|cmn|yue)(-|$)/.test(lang)) zh++;
        if (/hk|yue|mo\b|cantonese|粤|粵|廣東|广东/.test(lang + " " + name)) return;
        var s = -1;
        if (lang === "zh-cn" || lang === "zh-hans-cn" || lang === "zh-hans" || lang.indexOf("cmn-hans") === 0 || lang === "cmn-cn") s = 10;
        else if (lang === "zh" || lang === "cmn") s = 7;
        else if (lang === "zh-tw" || lang.indexOf("cmn-hant") === 0 || lang === "zh-hant") s = 3;
        else if (lang.indexOf("zh") === 0 || lang.indexOf("cmn") === 0) s = 2;
        if (s < 0) return;
        if (v.localService) s += 2;
        if (/tingting|ting-ting|婷婷|xiaoxiao|xiaoyi|yunxi|yunyang|huihui|kangkang|yaoyao|lili|li-mu|limu|yu-shu|yushu|binbin|lilian|shanshan|meijia|普通话|mandarin/.test(name)) s += 1;
        /* macOS/iOS list character voices under every language; never prefer them over a regular voice. */
        if (/\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|albert|bahh|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy|bad news|good news)\b/.test(name)) s -= 1.5;
        if (s > bestScore) { bestScore = s; best = v; }
      });
      voice = best;
      voiceCount = list.length; zhCount = zh;
      if (list.length) voicesChecked = true;
    }
    if (synth) {
      pickVoice();
      try {
        if (synth.addEventListener) synth.addEventListener("voiceschanged", function () { pickVoice(); checkNotice(); });
        else synth.onvoiceschanged = function () { pickVoice(); checkNotice(); };
      } catch (e) { /* ignore */ }
    }
    /* Always a hyphenated BCP-47 tag (Android reports "zh_CN"). */
    function voiceLang() {
      var l = voice && voice.lang ? String(voice.lang).replace(/_/g, "-").replace(/-?#.*$/, "") : "";
      return /^(zh|cmn)(-|$)/i.test(l) ? l : "zh-CN";
    }

    /* ---- platform guess (for hints and the diagnostic line) ---- */
    function platform() {
      var nav = global.navigator || {}, ua = String(nav.userAgent || "");
      var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
      var android = /Android/.test(ua);
      var os = ios ? (/iPad|Macintosh/.test(ua) ? "iPadOS" : "iOS") : android ? "Android" : "Desktop";
      var app = ua.match(/MicroMessenger|QQ\/|Weibo|FBAN|FBAV|Instagram|Line\/|DingTalk|AlipayClient/);
      if (app) {
        var names = { "MicroMessenger": "WeChat", "QQ/": "QQ", "FBAN": "Facebook", "FBAV": "Facebook", "Line/": "LINE", "AlipayClient": "Alipay" };
        return { kind: "inapp", ios: ios, label: os + " " + (names[app[0]] || app[0]) + "-App" };
      }
      var br;
      if (ios) br = /CriOS/.test(ua) ? "Chrome" : /FxiOS/.test(ua) ? "Firefox" : /EdgiOS/.test(ua) ? "Edge" : "Safari";
      else br = /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox\//.test(ua) ? "Firefox" : /Edg(A|e)?\//.test(ua) ? "Edge"
        : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
      return { kind: ios ? "ios" : android ? "android" : "other", ios: ios, label: os + " " + br };
    }
    var SILENT_TEXT = {
      inapp: "In diesem App-internen Browser (z. B. WeChat) fehlt oft die Sprachausgabe. Bitte öffnen Sie die Seite über „Im Browser öffnen“ in Safari oder Chrome.",
      ios: "Kein Ton zu hören? Bitte prüfen Sie, ob der Stummmodus ausgeschaltet ist (Schalter an der Seite bzw. Stummmodus im Kontrollzentrum) und die Lautstärke hoch genug ist.",
      android: "Für die Aussprache braucht Android eine Sprachausgabe mit chinesischer Stimme: Einstellungen → System → Sprachen & Eingabe → Text-in-Sprache-Ausgabe. Installieren Sie dort die Sprachdaten für Chinesisch (z. B. über „Sprachdienste von Google“).",
      other: "Die Aussprache konnte nicht abgespielt werden. Bitte prüfen Sie Lautstärke und Sprachausgabe Ihres Geräts oder versuchen Sie einen anderen Browser."
    };
    function packLabel() {
      if (packState === "ready") return "Aufnahmen: " + (typeof pack.count === "number" ? pack.count + " geladen" : "geladen");
      if (packState === "loading") return "Aufnahmen: lädt";
      if (packState === "missing") return "Aufnahmen: nicht verfügbar";
      return gate ? "Aufnahmen: vom Browser nicht unterstützt" : "";   /* no gate (standalone page): no pack at all */
    }
    /* One line the user can read out to us. reason (optional) right after the voice. */
    function diagnose(reason) {
      var p = platform();
      return "Diagnose: " + p.label + " · " + voiceCount + " Stimmen, " + zhCount + " chinesisch · Stimme: " +
        (voice && voice.name ? voice.name : "keine") + (reason ? " · " + reason : "") + (packLabel() ? " · " + packLabel() : "") +
        (lastClipError ? " · Aufnahme-Fehler: " + lastClipError : "");
    }
    var silentShown = false;
    function reportSilent(reason) {
      if (silentShown) return;
      silentShown = true;
      showNotice(SILENT_TEXT[platform().kind], diagnose(reason));
    }
    /* iOS in silent mode fires every event normally, so it cannot be detected: one quiet tip, remembered. */
    function muteTip() {
      if (state.settings.muteTip || !platform().ios) return;
      state.settings.muteTip = true; save();
      showNotice("Kein Ton? Bitte Stummmodus ausschalten und Lautstärke prüfen.");
    }

    function engineBusy() { try { return !!(synth.speaking || synth.pending); } catch (e) { return false; } }
    function engineSpeaking() { try { return !!synth.speaking; } catch (e) { return false; } }
    function cancelEngine() { lastCancel = now(); try { synth.cancel(); } catch (e) { /* ignore */ } }
    function audioSession() {
      if (sessionSet) return;
      sessionSet = true;
      /* Safari 16.4+: may let speech play with the ring/silent switch on (unverified, best effort). */
      try { var nav = global.navigator; if (nav && nav.audioSession) nav.audioSession.type = "playback"; } catch (e) { /* ignore */ }
    }

    /* iOS only speaks inside a user gesture until the page is "unlocked": speak a silent utterance on the first tap. */
    function onGesture() {
      gestured = true; inGesture = true;
      setTimeout(function () { inGesture = false; }, 0);
      unlockAudio();
      if (!synth || unlockTried) return;
      unlockTried = true;
      audioSession();
      /* An own utterance that never started is stuck: the tapped button's handler will cancel it and speak itself. */
      if (current || engineBusy()) return;
      var u = new global.SpeechSynthesisUtterance(" ");
      u.volume = 0; u.lang = "zh-CN"; u.rate = 1;
      unlockU = u; unlockDone = false;
      u.onstart = function () { everStarted = true; };
      u.onend = u.onerror = function () { unlockDone = true; };
      setTimeout(function () { unlockDone = true; }, 2000);
      try { synth.speak(u); } catch (e) { unlockDone = true; }
    }
    if (synth || el) {
      try {
        document.addEventListener("touchend", onGesture, true);
        document.addEventListener("click", onGesture, true);
        /* Chrome keeps speaking after the page is left or reloaded. */
        if (global.addEventListener) global.addEventListener("pagehide", function () { stop(); });
      } catch (e) { /* ignore */ }
    }

    function setActive(btn) {
      clearActive();
      if (!btn) return;
      activeBtn = btn;
      btn.classList.add("is-playing");
    }
    function clearActive() {
      if (activeBtn) activeBtn.classList.remove("is-playing");
      activeBtn = null;
    }
    function rate(slow, careful) {
      /* tone demonstrations: clearly slower than sentences */
      if (careful) return slow ? (state.settings.slow ? 0.35 : 0.4) : (state.settings.slow ? 0.4 : 0.5);
      if (slow) return state.settings.slow ? 0.45 : 0.55;
      return state.settings.slow ? 0.55 : 0.85;
    }

    function speak(text, opts) {
      opts = opts || {};
      if (!opts.seq && seq) stopSeq();
      if (!text) return ttsSpeak(text, opts);
      /* Second press on the playing button stops it, unless nothing has ever been heard (a blocked auto-play): then play. */
      if (!opts.seq && opts.btn && opts.btn === activeBtn && (curStarted || everStarted)) { stop(); return false; }
      if (packState === "ready" && clipFor(text, opts)) return playClip(text, opts);
      if (packState === "loading" && !waitedOut) return waitForPack(text, opts);
      return ttsSpeak(text, opts);
    }
    /* Pack key for a request: the careful variant for tone demonstrations, else the text itself. */
    function clipFor(text, opts) {
      if (opts.careful && hasClip(clipKey(text, true))) return clipKey(text, true);
      return hasClip(text) ? text : null;
    }

    /* ---- Web Speech ---- */
    function ttsSpeak(text, opts) {
      if (!synth || !text) {
        if (opts.onsource) opts.onsource("none");
        checkNotice(true);
        if (!synth) reportSilent("keine Sprachausgabe");
        if (opts.onerror) opts.onerror();
        return false;
      }
      haltClip();
      lastSource = "Sprachsynthese";
      if (opts.onsource) opts.onsource("tts");
      audioSession();
      if (opts.btn || opts.seq) muteTip();     /* only when Web Speech is really used */
      token++;
      var my = token, done = false, started = false, quiet = 0, t0 = 0, myPoll = null;
      var afterGesture = gestured, prev = current;
      if (poll) { clearInterval(poll); poll = null; }
      if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
      setActive(opts.btn);
      var u = new global.SpeechSynthesisUtterance(text);
      u.lang = voiceLang();
      if (voice) u.voice = voice;
      u.rate = typeof opts.rate === "number" ? opts.rate : rate(!!opts.slow, !!opts.careful);
      u.pitch = 1;
      current = u; curStarted = false;
      function markStarted() {
        var first = !started;
        started = true; everStarted = true;
        if (current === u) curStarted = true;
        if (first && opts.onstart && my === token) opts.onstart("tts");
      }
      function finish(ok) {
        if (done || my !== token) return;
        done = true;
        if (myPoll) { clearInterval(myPoll); if (poll === myPoll) poll = null; myPoll = null; }
        if (current === u) { current = null; curStarted = false; }
        clearActive();
        if (ok && opts.onend) opts.onend();
        if (!ok && opts.onerror) opts.onerror();
      }
      u.onstart = markStarted;
      u.onboundary = markStarted;
      u.onend = function () { finish(true); };
      u.onerror = function (e) {
        var err = e && e.error;
        if (err === "interrupted" || err === "canceled") { if (my === token) finish(false); return; }
        /* "not-allowed" before the first tap is the expected autoplay block: stay quiet. */
        if (afterGesture || err !== "not-allowed") reportSilent("Fehler " + (err || "unbekannt"));
        finish(false);
      };
      function go() {
        delayTimer = null;
        if (my !== token) return;
        t0 = now();
        try {
          if (synth.paused) synth.resume();
          synth.speak(u);
        } catch (e) { reportSilent("Fehler " + (e && e.name ? e.name : "speak")); finish(false); return; }
        /* Watchdog: some engines never fire onend; phones may take seconds to start. */
        myPoll = poll = setInterval(function () {
          if (my !== token || done) { clearInterval(myPoll); if (poll === myPoll) poll = null; return; }
          var el = now() - t0, speaking = engineSpeaking();
          if (speaking && unlockDone) markStarted();
          if (el > CAP) { finish(true); return; }
          if (!started) {
            if (el > START_TIMEOUT) {
              /* Never started. Before the first tap this is a blocked auto-play: reset quietly. No cancel: a slow engine may still speak. */
              if (afterGesture) reportSilent("kein Start");
              finish(false);
            }
            return;
          }
          quiet = speaking || engineBusy() ? 0 : quiet + 1;
          if (quiet >= 2) finish(true);
        }, 300);
      }
      var busy = engineBusy();
      if (unlockU && !unlockDone && !prev) go();                 /* only the silent unlock is queued: queue behind it */
      else if (inGesture && !everStarted) { if (busy || prev) cancelEngine(); go(); }  /* locked page: stay inside the tap */
      else if (busy || prev) {                                   /* something is playing: cancel, speak a moment later */
        cancelEngine();
        delayTimer = setTimeout(go, RESTART_DELAY);
      } else if (now() - lastCancel < RESTART_DELAY) delayTimer = setTimeout(go, RESTART_DELAY);
      else go();                                                 /* idle: speak at once (keeps the gesture) */
      return true;
    }

    function stopSeq() {
      if (!seq) return;
      var s = seq; seq = null;
      if (s.timer) clearTimeout(s.timer);
      if (s.onstop) s.onstop();
    }
    function haltTts() {
      if (poll) { clearInterval(poll); poll = null; }
      if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
      var own = !!current;
      current = null; curStarted = false;
      /* Do not cancel an idle engine (a cancel right before the next speak can swallow it) or the silent unlock. */
      if (synth && (own || (engineBusy() && unlockDone))) cancelEngine();
    }
    function stop() {
      stopSeq();
      token++;
      haltTts();
      haltClip();
      clearActive();
    }

    /* ---- recorded clips ---- */
    function silentWav() {
      function le(n, bytes) { var s = ""; for (var i = 0; i < bytes; i++) { s += String.fromCharCode(n & 255); n = n >>> 8; } return s; }
      var n = 400, d = "";
      for (var i = 0; i < n; i++) d += String.fromCharCode(128);
      return "data:audio/wav;base64," + global.btoa("RIFF" + le(36 + n, 4) + "WAVEfmt " + le(16, 4) + le(1, 2) + le(1, 2) +
        le(8000, 4) + le(8000, 4) + le(1, 2) + le(8, 2) + "data" + le(n, 4) + d);
    }
    /* iOS lets an element play from script once it has played inside a tap: start a silent clip on the
       first tap (synchronously, in the gesture), on the same element that plays everything later. */
    function unlockAudio() {
      if (!el || audioUnlocked) return;
      audioUnlocked = true;
      if (clip) return;
      try {
        el.src = silentWav();
        var p = el.play();
        if (p && typeof p.then === "function") p.then(null, function () { /* superseded or refused: harmless */ });
      } catch (e) { /* ignore */ }
    }
    function packSettled(pk) {
      if (packState !== "loading") return;
      if (pk && typeof pk.has === "function" && typeof pk.blob === "function") { pack = pk; packState = "ready"; }
      else packState = "missing";
      var w = packWaiters; packWaiters = [];
      w.forEach(function (f) { f(); });
      if (noticeDeferred) checkNotice(noticeDeferred === "force");
    }
    function initPack() {
      if (packState !== "loading" || packAsked) return;
      packAsked = true;
      var p = null;
      try { p = gate.audio(); } catch (e) { p = null; }
      if (!p || typeof p.then !== "function") { packSettled(null); return; }
      p.then(packSettled, function () { packSettled(null); });
    }
    if (el) setTimeout(initPack, PACK_DELAY);
    function hasClip(text) { try { return !!pack.has(text); } catch (e) { return false; } }
    /* kind: "careful" (slow recording of a tone item), "plain" (normal recording) */
    function clipRate(slow, r, kind, careful) {
      if (typeof r === "number" && isFinite(r) && r > 0) return Math.max(0.5, Math.min(2, r / 0.85));
      if (kind === "careful") return slow ? (state.settings.slow ? 0.75 : 0.8) : (state.settings.slow ? 0.9 : 1);
      if (careful || slow) return state.settings.slow ? 0.6 : 0.7;   /* tone item without its careful clip: slowed sentence clip */
      return state.settings.slow ? 0.7 : 1;
    }
    function releaseUrl() {
      if (!clipUrl) return;
      try { URLS.revokeObjectURL(clipUrl); } catch (e) { /* ignore */ }
      clipUrl = null;
    }
    function haltClip() {
      var j = clip;
      clip = null;
      if (j) {
        j.done = true;
        if (j.timer) { clearTimeout(j.timer); j.timer = null; }
        try { el.pause(); } catch (e) { /* ignore */ }
      }
      releaseUrl();
    }
    /* Speak request while the pack is still loading: wait a little (the first tap already unlocked the element). */
    function waitForPack(text, opts) {
      initPack();
      haltTts(); haltClip();
      token++;
      var my = token, settled = false;
      setActive(opts.btn);
      function go(timedOut) {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        if (timedOut === true && packState === "loading") waitedOut = true;   /* slow download: do not make every tap wait */
        if (my !== token) return;
        if (packState === "ready" && clipFor(text, opts)) playClip(text, opts);
        else ttsSpeak(text, opts);
      }
      var t = setTimeout(function () { go(true); }, WAIT_PACK);
      packWaiters.push(go);
      return true;
    }
    function playClip(text, opts) {
      var key = clipFor(text, opts), blob = null;
      try { blob = key ? pack.blob(key) : null; } catch (e) { blob = null; }
      if (!blob) return ttsSpeak(text, opts);
      haltTts();
      haltClip();
      token++;
      var job = { my: token, text: text, key: key, opts: opts, url: null, started: false, done: false, timer: null };
      try { job.url = URLS.createObjectURL(blob); } catch (e) { return ttsSpeak(text, opts); }
      clip = job; clipUrl = job.url; audioUnlocked = true;
      lastSource = "Aufnahme";
      setActive(opts.btn);
      if (opts.onsource) opts.onsource("clip");
      var r = clipRate(!!opts.slow, opts.rate, key !== text ? "careful" : "plain", !!opts.careful);
      try {
        el.src = job.url;
        /* loading resets playbackRate to defaultPlaybackRate: set both. Keep the pitch (tones!). */
        el.defaultPlaybackRate = r; el.playbackRate = r;
        el.preservesPitch = true; el.webkitPreservesPitch = true; el.mozPreservesPitch = true;
      } catch (e) { /* ignore */ }
      var p;
      try { p = el.play(); } catch (e) { clipFailed(job, e && e.name ? e.name : "play"); return true; }
      if (p && typeof p.then === "function") {
        p.then(function () { clipStarted(job); }, function (e) { clipFailed(job, e && e.name ? e.name : "play"); });
      }
      job.timer = setTimeout(function () { clipFailed(job, "kein Start"); }, START_TIMEOUT);
      return true;
    }
    function clipStarted(job) {
      if (job !== clip || job.done || job.started) return;
      job.started = true; everStarted = true; lastClipError = "";
      if (job.timer) clearTimeout(job.timer);
      job.timer = setTimeout(function () { clipDone(job, true); }, CAP);   /* never stuck "playing" */
      if (job.opts.onstart && job.my === token) job.opts.onstart("clip");
    }
    function clipDone(job, ok) {
      if (job !== clip || job.done) return;
      job.done = true;
      if (job.timer) { clearTimeout(job.timer); job.timer = null; }
      clip = null;
      releaseUrl();
      if (job.my !== token) return;
      clearActive();
      if (ok && job.opts.onend) job.opts.onend();
      if (!ok && job.opts.onerror) job.opts.onerror();
    }
    /* Could not play: before it started, say it with Web Speech instead; afterwards it simply ends. */
    function clipFailed(job, reason) {
      if (job !== clip || job.done) return;
      if (job.started) { clipDone(job, false); return; }
      lastClipError = String(reason || "unbekannt");
      job.done = true;
      if (job.timer) { clearTimeout(job.timer); job.timer = null; }
      clip = null;
      try { el.pause(); } catch (e) { /* ignore */ }
      releaseUrl();
      if (job.my !== token) return;
      ttsSpeak(job.text, job.opts);
    }
    function current_clip_event(fn) {
      return function () { var j = clip; if (j && !j.done && el.src === j.url) fn(j); };
    }
    if (el) {
      try {
        el.addEventListener("playing", current_clip_event(clipStarted));
        el.addEventListener("ended", current_clip_event(function (j) { clipDone(j, true); }));
        /* the system paused it (call, other app): over, like the end */
        el.addEventListener("pause", current_clip_event(function (j) { if (j.started) clipDone(j, true); }));
        el.addEventListener("error", current_clip_event(function (j) {
          var c = el.error && el.error.code;
          clipFailed(j, "Medienfehler" + (c ? " " + c : ""));
        }));
        if (!synth && global.addEventListener) global.addEventListener("pagehide", function () { stop(); });
      } catch (e) { /* ignore */ }
    }

    /* Play texts one after another. opts: onIndex(i), onstop(), slow */
    function sequence(texts, opts) {
      stop();
      if (!synth && packState !== "ready" && packState !== "loading") {
        checkNotice(true); reportSilent("keine Sprachausgabe"); if (opts.onstop) opts.onstop(); return;
      }
      var s = { i: 0, timer: null, onstop: opts.onstop };
      seq = s;
      function step() {
        if (seq !== s) return;
        if (s.i >= texts.length) { stopSeq(); return; }
        if (opts.onIndex) opts.onIndex(s.i);
        speak(texts[s.i], {
          seq: true, slow: opts.slow, careful: opts.careful,
          onend: function () { if (seq !== s) return; s.i++; s.timer = setTimeout(step, opts.careful ? SEQ_GAP_CAREFUL : SEQ_GAP); },
          onerror: function () { if (seq === s) stopSeq(); }
        });
      }
      step();
    }

    var noticeShown = false, noticeDeferred = null;
    function checkNotice(force) {
      if (noticeShown) return;
      if (packState === "loading") { if (force || !noticeDeferred) noticeDeferred = force ? "force" : "check"; return; }
      noticeDeferred = null;
      if (packState === "ready") return;      /* recordings cover what the page says */
      var msg = null;
      if (!synth) msg = "Ihr Browser unterstützt keine Sprachausgabe – die Hörfunktionen bleiben stumm, alles andere funktioniert.";
      else if (!voice && (voicesChecked || force)) msg = "Auf diesem Gerät ist keine chinesische Stimme installiert. Die Aussprache kann fehlen oder falsch klingen. Tipp: In den Systemeinstellungen unter Sprachausgabe eine Stimme für Chinesisch (Mandarin, China) hinzufügen.";
      if (!msg) return;
      noticeShown = true;
      showNotice(msg);
    }
    /* An empty voice list (common on Android) says nothing: the engine may still speak zh-CN by language tag. */
    setTimeout(function () { pickVoice(); checkNotice(); }, 1800);

    return {
      speak: speak, stop: stop, sequence: sequence, available: !!synth, checkNotice: checkNotice,
      /* a recording exists for exactly this text (generated sentences normally have none) */
      hasClip: function (text) { return packState === "ready" && hasClip(text); },
      /* a Chinese speech-synthesis voice was found on this device */
      hasVoice: function () { return !!(synth && voice); },
      /* for the "Ton testen" status line */
      diagnose: function () { return diagnose(""); },
      SEQ_GAP: SEQ_GAP, SEQ_GAP_CAREFUL: SEQ_GAP_CAREFUL,
      source: function () { return lastSource; }
    };
  })();

  /* ---------- shared UI pieces ---------- */
  function zhEl(tag, text, cls) {
    return h(tag, { class: "hy-zh" + (cls ? " " + cls : ""), lang: "zh-Hans", text: text });
  }
  function pyEl(tag, text, cls) {
    var el = h(tag, { class: "hy-py" + (cls ? " " + cls : "") });
    pinyinTokens(text).forEach(function (t) {
      if (t.tone === null) el.appendChild(document.createTextNode(t.text));
      else el.appendChild(h("span", { class: "hy-t" + t.tone, text: t.text }));
    });
    return el;
  }
  function deWrap(children) {
    var wrap = h("div", { class: "hy-dewrap" });
    var btn = h("button", { type: "button", class: "hy-reveal", text: "Deutsch zeigen" });
    btn.addEventListener("click", function () { wrap.classList.add("is-revealed"); });
    return append(append(wrap, btn), children);
  }
  function playBtn(getText, opts) {
    opts = opts || {};
    var label = opts.label || (opts.slow ? "Langsam anhören" : "Anhören");
    var b = h("button", {
      type: "button", class: "hy-btn hy-btn--icon hy-play" + (opts.slow ? " hy-play--slow" : "") + (opts.cls ? " " + opts.cls : ""),
      "aria-label": label, title: label
    });
    if (opts.slow) b.appendChild(h("span", { class: "hy-turtle", "aria-hidden": "true", text: "🐢" }));
    else b.appendChild(icon("play"));
    if (opts.text) b.appendChild(h("span", { class: "hy-btn__text", text: opts.text }));
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      Speech.speak(typeof getText === "function" ? getText() : getText, { btn: b, slow: !!opts.slow, careful: !!opts.careful });
    });
    return b;
  }
  function audioPair(text, careful) {
    return h("div", { class: "hy-audio" }, [playBtn(text, { careful: careful }), playBtn(text, { slow: true, careful: careful })]);
  }
  function msg(text, cls) {
    return h("p", { class: "hy-msg" + (cls ? " " + cls : ""), text: text });
  }
  function sectionHead(title, extra) {
    return h("div", { class: "hy-section__head" }, [h("h3", { class: "hy-h3", text: title }), extra || null]);
  }
  function toggleBtn(label, pressed, onToggle, cls) {
    var b = h("button", { type: "button", class: "hy-btn hy-toggle" + (cls ? " " + cls : ""), "aria-pressed": pressed ? "true" : "false" }, label);
    b.addEventListener("click", function () {
      var now = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", now ? "true" : "false");
      onToggle(now, b);
    });
    return b;
  }

  /* ---------- AI help (opt-in; only when the Worker says it is configured) ---------- */
  var AI_GATE = global.HANYU_GATE && typeof global.HANYU_GATE.ai === "function" ? global.HANYU_GATE : null;
  var AI_STORE_KEY = "hanyu.ai.v1";
  var AI_MSG = {
    offline: "KI-Hilfe gerade nicht erreichbar.",
    rate: "Zu viele Anfragen – bitte kurz warten.",
    mark: "KI-Erklärung – kann Fehler enthalten.",
    markCheck: "KI-Prüfung – kann Fehler enthalten.",
    markChat: "KI-Gespräch – kann Fehler enthalten."
  };
  /* The feature flag of the content on screen (false without the gate, e.g. a standalone page). */
  function aiFeature() {
    try { return !!(AI_GATE && typeof AI_GATE.features === "function" && AI_GATE.features().ai === true); } catch (e) { return false; }
  }
  function aiVersion() {
    try { return AI_GATE && typeof AI_GATE.version === "function" ? String(AI_GATE.version() || "") : ""; } catch (e) { return ""; }
  }
  /* -> Promise of { ok, data } | { ok: false, status, reason }; never rejects. */
  function aiCall(kind, payload) {
    var p;
    try { p = AI_GATE.ai(kind, payload); } catch (e) { p = null; }
    if (!p || typeof p.then !== "function") return Promise.resolve({ ok: false, status: 0, reason: "offline" });
    return p.then(function (r) { return r && typeof r === "object" ? r : { ok: false, status: 0, reason: "failed" }; },
      function () { return { ok: false, status: 0, reason: "offline" }; });
  }
  function aiErrorText(r) { return r && (r.status === 429 || r.reason === "rate") ? AI_MSG.rate : AI_MSG.offline; }
  function aiCacheRead() {
    try { var c = JSON.parse(global.localStorage.getItem(AI_STORE_KEY) || "null"); return c && typeof c === "object" ? c : { v: 1, items: {} }; } catch (e) { return { v: 1, items: {} }; }
  }
  function aiCacheGet(id) {
    var e = (aiCacheRead().items || {})[aiCacheKey(id, aiVersion())];
    return e && e.d ? aiExplainData(e.d) : null;
  }
  function aiCachePut(id, data) {
    try { global.localStorage.setItem(AI_STORE_KEY, JSON.stringify(aiCacheAdd(aiCacheRead(), aiCacheKey(id, aiVersion()), data, Date.now(), AI_CACHE_CAP))); } catch (e) { /* quota etc. */ }
  }
  function setAiSetting(on) {
    state.settings.ai = !!on;
    save();
    if (els.aiToggle) els.aiToggle.setAttribute("aria-pressed", on ? "true" : "false");
  }
  /* Chinese text from the model: characters, plus pinyin only when it passes the mechanical check. */
  function aiZhBlock(zh, py, cls) {
    var box = h("div", { class: "hy-ai__zh" + (cls ? " " + cls : "") }, [zhEl("p", zh, "hy-ai__hanzi")]);
    if (aiPinyinOk(zh, py)) box.appendChild(pyEl("p", py, "hy-ai__py"));
    if (Speech.hasClip(zh)) box.appendChild(h("div", { class: "hy-ai__play" }, playBtn(zh)));
    return box;
  }
  /* Inline consent box (replaces the contents of `host`). */
  function aiConsent(host, onYes, onNo) {
    clear(host);
    var yes = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-btn--small", text: "Aktivieren" });
    var no = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Nicht jetzt" });
    var box = h("div", { class: "hy-ai hy-ai__consent", role: "group", "aria-label": "KI-Hilfe aktivieren?" }, [
      h("p", { class: "hy-ai__title", text: "KI-Hilfe aktivieren?" }),
      h("p", { class: "hy-ai__text", text: "Für die KI-Hilfe werden der Satz und Ihre Eingabe an den KI-Dienst DeepSeek (Anbieter aus China) gesendet – ohne Ihren Namen." }),
      h("p", { class: "hy-ai__small", text: "Sie können das jederzeit in den Einstellungen unter „KI-Hilfe“ ändern." }),
      h("div", { class: "hy-ai__btns" }, [yes, no])
    ]);
    yes.addEventListener("click", function (e) { e.stopPropagation(); setAiSetting(true); clear(host); onYes(); });
    no.addEventListener("click", function (e) { e.stopPropagation(); setAiSetting(false); clear(host); if (onNo) onNo(); });
    host.appendChild(box);
    return box;
  }
  function aiStatus(host, text, cls) {
    clear(host);
    host.appendChild(h("p", { class: "hy-ai__status" + (cls ? " " + cls : ""), text: text }));
  }
  function aiRenderExplain(host, d) {
    clear(host);
    var kids = [
      h("p", { class: "hy-ai__mark", text: AI_MSG.mark }),
      h("p", { class: "hy-ai__summary", text: d.summary }),
      h("ul", { class: "hy-ai__points" }, d.points.map(function (t) { return h("li", { text: t }); }))
    ];
    if (d.examples.length) {
      kids.push(h("p", { class: "hy-ai__sub", text: d.examples.length === 1 ? "Variante" : "Varianten" }));
      kids.push(h("div", { class: "hy-ai__examples" }, d.examples.map(function (e) {
        return h("div", { class: "hy-ai__ex" }, [aiZhBlock(e.zh, e.py), h("p", { class: "hy-ai__de", text: e.de })]);
      })));
    }
    host.appendChild(h("div", { class: "hy-ai__card" }, kids));
  }
  var aiUid = 0;
  /* "Erklären" button + inline panel for phrase p. Returns { btn, panel, el } (el = both, stacked). */
  function explainWidget(p) {
    aiUid++;
    var pid = "hy-ai-x-" + aiUid, busy = false;
    var btn = h("button", { type: "button", class: "hy-btn hy-btn--small hy-ai__btn", "aria-expanded": "false", "aria-controls": pid, text: "Erklären" });
    var body = h("div", { class: "hy-ai__body", "aria-live": "polite" });
    var panel = h("div", { class: "hy-ai hy-ai__panel", id: pid, hidden: true }, body);
    function load() {
      var cached = aiCacheGet(p.id);
      if (cached) { aiRenderExplain(body, cached); return; }
      if (state.settings.ai !== true) { aiConsent(body, load, function () { close(); }); return; }
      if (busy) return;
      busy = true;
      aiStatus(body, "KI erklärt den Satz …", "is-busy");
      aiCall("explain", { id: p.id }).then(function (r) {
        busy = false;
        var d = r.ok ? aiExplainData(r.data) : null;
        if (d) { aiCachePut(p.id, d); aiRenderExplain(body, d); }
        else aiStatus(body, r.ok ? AI_MSG.offline : aiErrorText(r), "is-quiet");
      });
    }
    function close() { panel.hidden = true; btn.setAttribute("aria-expanded", "false"); }
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (!panel.hidden) { close(); return; }
      panel.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      load();
    });
    return { btn: btn, panel: panel, el: h("div", { class: "hy-ai__wrap" }, [h("div", { class: "hy-ai__bar" }, btn), panel]) };
  }

  /* Phrase card. opts: { link: true (show scenario link), label: string, actions: false } */
  function phraseCard(p, opts) {
    opts = opts || {};
    var hasId = !!(p.id && BY_ID[p.id] === p);
    var card = h("article", { class: "hy-card hy-phrase" + (opts.compact ? " hy-phrase--compact" : "") });
    if (opts.label) card.appendChild(h("p", { class: "hy-eyebrow", text: opts.label }));
    var main = h("div", { class: "hy-phrase__text" }, [zhEl("p", p.zh, "hy-phrase__zh"), pyEl("p", p.py)]);
    var deKids = [h("p", { class: "hy-de", text: p.de })];
    if (p.lit) deKids.push(h("p", { class: "hy-lit" }, [h("span", { class: "hy-lit__label", text: "Wörtlich: " }), p.lit]));
    main.appendChild(deWrap(deKids));
    var actions = h("div", { class: "hy-phrase__actions" }, [playBtn(p.zh), playBtn(p.zh, { slow: true })]);
    if (hasId && opts.actions !== false) {
      var fav = toggleBtn(icon("star"), !!state.fav[p.id], function (on) {
        if (on) state.fav[p.id] = 1; else delete state.fav[p.id];
        save();
      }, "hy-btn--icon hy-fav");
      fav.setAttribute("aria-label", "Favorit"); fav.setAttribute("title", "Als Favorit markieren");
      var learned = toggleBtn([icon("check"), h("span", { class: "hy-btn__text", text: "gelernt" })], !!state.learned[p.id], function (on) {
        if (on) state.learned[p.id] = 1; else delete state.learned[p.id];
        save(); updateStats();
        var bar = document.querySelector('[data-hy-progress="' + p.scenario.id + '"]');
        if (bar) setProgress(bar, p.scenario);
      }, "hy-learned");
      learned.setAttribute("title", "Als gelernt markieren");
      actions.appendChild(fav); actions.appendChild(learned);
    }
    card.appendChild(h("div", { class: "hy-phrase__row" }, [main, actions]));
    if (p.note) card.appendChild(h("p", { class: "hy-note" }, [h("span", { class: "hy-note__icon", "aria-hidden": "true", text: "💡" }), h("span", { text: p.note })]));
    if (p.words && p.words.length) {
      var det = h("details", { class: "hy-words" }, [h("summary", { text: "Wort für Wort" })]);
      var tiles = h("div", { class: "hy-tiles" });
      p.words.forEach(function (w) {
        var t = h("button", { type: "button", class: "hy-tile", title: "Wort anhören" }, [
          zhEl("span", w.zh, "hy-tile__zh"), pyEl("span", w.py, "hy-tile__py"), h("span", { class: "hy-tile__de", text: w.de })
        ]);
        t.addEventListener("click", function () { Speech.speak(w.zh, { btn: t }); });
        tiles.appendChild(t);
      });
      det.appendChild(tiles);
      card.appendChild(det);
    }
    if (hasId && opts.actions !== false && aiFeature()) card.appendChild(explainWidget(p).el);
    if (opts.link && opts.linkHref) {
      card.appendChild(h("a", { class: "hy-cardlink", href: opts.linkHref, text: opts.linkText || "Zur Situation" }));
    } else if (opts.link && p.scenario) {
      card.appendChild(h("a", { class: "hy-cardlink", href: "#/situationen/" + encodeURIComponent(p.scenario.id) },
        "Zur Situation: " + p.scenario.title));
    }
    return card;
  }

  function setProgress(bar, sc) {
    var total = sc.phrases.length, done = learnedCount(sc.phrases);
    var fill = bar.querySelector(".hy-bar__fill");
    if (fill) fill.style.width = (total ? Math.round(100 * done / total) : 0) + "%";
    var lbl = bar.parentNode && bar.parentNode.querySelector(".hy-scen__count");
    if (lbl) lbl.textContent = done + " / " + total + " gelernt";
  }

  /* ---------- layout skeleton ---------- */
  var els = {};
  var noticeHost = h("div", { class: "hy-notices" });
  function showNotice(text, detail) {
    var n = h("div", { class: "hy-notice", role: "status" }, [h("span", {}, detail ? [text, h("br"), h("small", { text: detail })] : text)]);
    var x = h("button", { type: "button", class: "hy-btn hy-btn--ghost hy-notice__close", "aria-label": "Hinweis schließen", text: "×" });
    x.addEventListener("click", function () { if (n.parentNode) n.parentNode.removeChild(n); });
    n.appendChild(x);
    noticeHost.appendChild(n);
  }

  /* "Ton testen": plays 你好 and says what happened – the line a phone user can read out to us. */
  function soundTest() {
    var btn = h("button", { type: "button", class: "hy-btn hy-btn--small hy-soundtest__btn" }, [icon("play"), h("span", { class: "hy-btn__text", text: "Ton testen" })]);
    var line = h("span", { class: "hy-soundtest__line" });
    var diag = h("small", { class: "hy-soundtest__diag" });
    var out = h("p", { class: "hy-soundtest__status", role: "status", "aria-live": "polite", hidden: true }, [line, diag]);
    var SOURCE = { clip: "Aufnahme", tts: "Sprachsynthese", none: "keine – weder Aufnahme noch Sprachsynthese verfügbar" };
    var run = 0;
    function show(source, what) {
      out.hidden = false;
      line.textContent = "Quelle: " + (source ? SOURCE[source] || source : "wird ermittelt …") + " · " + what;
      diag.textContent = Speech.diagnose();
    }
    btn.addEventListener("click", function () {
      run++;
      var my = run, source = "", started = false;
      if (btn.classList.contains("is-playing")) { Speech.stop(); show(Speech.source() === "Aufnahme" ? "clip" : Speech.source() ? "tts" : "", "Wiedergabe angehalten."); return; }
      show("", "Aufnahmen werden geladen …");
      Speech.speak(TEST_TEXT, {
        btn: btn,
        onsource: function (src) { if (my !== run) return; source = src; started = false; show(src, src === "none" ? "Keine Wiedergabe möglich." : "Wiedergabe wird gestartet …"); },
        onstart: function () { if (my !== run) return; started = true; show(source, "Wiedergabe läuft …"); },
        onend: function () {
          if (my !== run) return;
          show(source, started ? "Wiedergabe gestartet und beendet. Nichts gehört? Bitte Lautstärke (und bei Sprachsynthese den Stummmodus) prüfen."
            : "Wiedergabe gemeldet als beendet, aber nicht als gestartet.");
        },
        onerror: function () { if (my !== run) return; show(source, started ? "Wiedergabe abgebrochen." : "Wiedergabe nicht gestartet."); }
      });
    });
    return h("div", { class: "hy-soundtest" }, [btn, out]);
  }

  function buildShell() {
    clear(ROOT);
    ROOT.classList.add("hy--ready");
    var search = h("input", {
      type: "search", class: "hy-input hy-search__input", id: "hy-search", placeholder: "Suchen: Deutsch, 汉字 oder Pinyin",
      "aria-label": "Sätze durchsuchen", autocomplete: "off", spellcheck: "false"
    });
    els.search = search;
    els.stats = h("p", { class: "hy-stats", "aria-live": "polite" });
    var settings = h("div", { class: "hy-settings", role: "group", "aria-label": "Anzeige-Einstellungen" });
    function setToggle(label, key, title) {
      var b = toggleBtn(label, state.settings[key], function (on) {
        state.settings[key] = on; save(); applySettings();
      }, "hy-chip");
      if (title) b.setAttribute("title", title);
      return b;
    }
    settings.appendChild(setToggle("Pinyin", "pinyin", "Pinyin anzeigen"));
    settings.appendChild(setToggle("Deutsch", "german", "Deutsche Übersetzung anzeigen (aus: zum Selbsttest per Klick aufdecken)"));
    settings.appendChild(setToggle("Töne farbig", "tones", "Pinyin-Silben nach Ton einfärben"));
    if (aiFeature()) {
      els.aiToggle = toggleBtn("KI-Hilfe", state.settings.ai === true, function (on) { setAiSetting(on); }, "hy-chip hy-chip--ai");
      els.aiToggle.setAttribute("title", "KI-Prüfung und KI-Erklärungen (Satz und Eingabe gehen an DeepSeek, ohne Ihren Namen)");
      settings.appendChild(els.aiToggle);
    }
    var tempo = h("div", { class: "hy-seg", role: "group", "aria-label": "Sprechtempo" });
    var bSlow = h("button", { type: "button", class: "hy-seg__btn", text: "langsam" });
    var bNorm = h("button", { type: "button", class: "hy-seg__btn", text: "normal" });
    function syncTempo() {
      bSlow.setAttribute("aria-pressed", state.settings.slow ? "true" : "false");
      bNorm.setAttribute("aria-pressed", state.settings.slow ? "false" : "true");
    }
    bSlow.addEventListener("click", function () { state.settings.slow = true; save(); syncTempo(); });
    bNorm.addEventListener("click", function () { state.settings.slow = false; save(); syncTempo(); });
    syncTempo();
    tempo.appendChild(h("span", { class: "hy-seg__label", text: "Tempo" }));
    tempo.appendChild(bSlow); tempo.appendChild(bNorm);
    settings.appendChild(tempo);
    settings.appendChild(soundTest());
    var resetBox = h("div", { class: "hy-reset" });
    function resetIdle() {
      clear(resetBox);
      var b = h("button", { type: "button", class: "hy-btn hy-btn--ghost hy-btn--small", text: "Fortschritt zurücksetzen" });
      b.addEventListener("click", function () {
        clear(resetBox);
        var yes = h("button", { type: "button", class: "hy-btn hy-btn--danger hy-btn--small", text: "Ja, alles löschen" });
        var no = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Abbrechen" });
        yes.addEventListener("click", function () {
          var keep = state.settings;
          state = defaults(); state.settings = keep; save();
          resetIdle(); updateStats(); render(true);
          resetBox.appendChild(h("span", { class: "hy-reset__q", role: "status", text: "Fortschritt gelöscht." }));
        });
        no.addEventListener("click", function () { resetIdle(); resetBox.querySelector("button").focus(); });
        append(resetBox, [h("span", { class: "hy-reset__q", text: "Favoriten, Lernstand und Karteikasten löschen?" }), yes, no]);
        no.focus();
      });
      resetBox.appendChild(b);
    }
    resetIdle();

    /* On phones the display settings are tucked behind this button (always visible on wider screens). */
    var prefsBtn = h("button", {
      type: "button", class: "hy-prefs-btn", "aria-expanded": "false", "aria-label": "Anzeige und Sprechtempo einstellen", title: "Anzeige & Tempo"
    }, icon("sliders"));
    prefsBtn.addEventListener("click", function () {
      var open = !ROOT.classList.contains("hy--prefs-open");
      ROOT.classList.toggle("hy--prefs-open", open);
      prefsBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });

    var head = h("header", { class: "hy-head" }, [
      h("div", { class: "hy-head__titles" }, [
        h("h1", { class: "hy-title", text: "Chinesisch für den Alltag" }),
        h("p", { class: "hy-sub" }, [zhEl("span", "实用为王", "hy-sub__zh"), " ", pyEl("span", "shíyòng wéi wáng", "hy-sub__py"), " – erst das, was man wirklich braucht."]),
        els.stats
      ]),
      h("div", { class: "hy-head__tools" }, [
        h("div", { class: "hy-search" }, [h("span", { class: "hy-search__icon" }, icon("search")), search]),
        prefsBtn
      ])
    ]);
    var tabs = h("nav", { class: "hy-tabs", "aria-label": "Bereiche" });
    els.tabs = {};
    [["situationen", "Situationen", "chat"], ["baukasten", "Satzbaukasten", "blocks"], ["aussprache", "Aussprache", "play"], ["ueben", "Üben", "cards"]].forEach(function (t) {
      var a = h("a", { class: "hy-tab", href: "#/" + t[0] }, [
        h("span", { class: "hy-tab__icon" }, icon(t[2])), h("span", { class: "hy-tab__label", text: t[1] })
      ]);
      els.tabs[t[0]] = a;
      a.addEventListener("click", function () { if (els.search.value) { els.search.value = ""; runSearch(); } });
      tabs.appendChild(a);
    });
    els.results = h("section", { class: "hy-results", hidden: true, "aria-label": "Suchergebnisse" });
    els.view = h("main", { class: "hy-view", id: "hy-view" });
    append(ROOT, [head, h("div", { class: "hy-bar-row" }, [tabs, settings]), resetBox, noticeHost, els.results, els.view]);

    var timer = null;
    search.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(runSearch, 140);
    });
    search.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { search.value = ""; runSearch(); }
    });
    applySettings();
    updateStats();
  }

  function applySettings() {
    ROOT.classList.toggle("hy--no-py", !state.settings.pinyin);
    ROOT.classList.toggle("hy--no-de", !state.settings.german);
    ROOT.classList.toggle("hy--tones", !!state.settings.tones);
    if (state.settings.german) {
      Array.prototype.forEach.call(ROOT.querySelectorAll(".hy-dewrap.is-revealed"), function (w) { w.classList.remove("is-revealed"); });
    }
  }

  function updateStats() {
    if (!els.stats) return;
    clear(els.stats);
    if (!PHRASES.length) { els.stats.textContent = "Noch keine Lerninhalte geladen."; return; }
    var due = dueList().length;
    append(els.stats, [
      h("strong", { text: String(learnedCount(PHRASES)) }), " / " + PHRASES.length + " Sätze gelernt · ",
      due ? h("a", { href: "#/ueben/karteikarten?bereich=faellig", text: due + (due === 1 ? " Karte" : " Karten") + " heute fällig" })
          : "heute nichts fällig"
    ]);
  }

  /* ---------- search ---------- */
  var searchIndex = null;
  function buildIndex() {
    var idx = [];
    function key(o) { return [normalize(o.zh), normalize(o.py), normalize(o.de)]; }
    PHRASES.forEach(function (p) { idx.push({ kind: "phrase", item: p, keys: key(p) }); });
    SCENARIOS.forEach(function (sc) {
      if (!sc.dialog) return;
      sc.dialog.lines.forEach(function (l) { idx.push({ kind: "dialog", item: l, sc: sc, keys: key(l) }); });
    });
    PATTERNS.forEach(function (pt) {
      pt.fillers.forEach(function (f) { idx.push({ kind: "filler", item: f, pattern: pt, keys: key(compose(pt, f)) }); });
    });
    return idx;
  }
  function runSearch() {
    var q = els.search.value.trim();
    var nq = normalize(q);
    if (!nq) {
      els.results.hidden = true; els.view.hidden = false; clear(els.results);
      return;
    }
    if (!searchIndex) searchIndex = buildIndex();
    var cjk = /[\u3400-\u9fff]/.test(nq);
    var hits = (nq.length < 2 && !cjk) ? [] : searchIndex.filter(function (e) {
      return e.keys[0].indexOf(nq) >= 0 || e.keys[1].indexOf(nq) >= 0 || e.keys[2].indexOf(nq) >= 0;
    });
    clear(els.results);
    els.view.hidden = true; els.results.hidden = false;
    var close = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Suche löschen" });
    close.addEventListener("click", function () { els.search.value = ""; runSearch(); els.search.focus(); });
    els.results.appendChild(h("div", { class: "hy-section__head" }, [
      h("h2", { class: "hy-h2", text: hits.length ? "Suchergebnisse (" + hits.length + ")" : "Keine Treffer" }), close
    ]));
    if (!hits.length) {
      els.results.appendChild(msg(nq.length < 2 && !cjk ? "Bitte mindestens zwei Buchstaben eingeben." : "Nichts gefunden. Pinyin bitte ohne Töne eingeben, z. B. „xiexie“."));
      return;
    }
    var list = h("div", { class: "hy-list" });
    hits.slice(0, 60).forEach(function (e) {
      if (e.kind === "phrase") list.appendChild(phraseCard(e.item, { link: true }));
      else if (e.kind === "dialog") list.appendChild(phraseCard(e.item, {
        label: "Dialog: " + (e.sc.dialog.title || e.sc.title), link: true,
        linkHref: "#/situationen/" + encodeURIComponent(e.sc.id), linkText: "Zur Situation: " + e.sc.title
      }));
      else {
        var full = compose(e.pattern, e.item);
        list.appendChild(phraseCard({ zh: full.zh, py: full.py, de: full.de, words: [] }, {
          label: "Satzbaukasten: " + e.pattern.title, link: true, linkHref: "#/baukasten", linkText: "Zum Satzbaukasten"
        }));
      }
    });
    if (hits.length > 60) list.appendChild(msg("… und " + (hits.length - 60) + " weitere. Bitte die Suche verfeinern."));
    els.results.appendChild(list);
  }

  /* ---------- routing ---------- */
  var route = { parts: [], query: {} };
  var session = null;
  function parseHash() {
    var raw = (global.location.hash || "").replace(/^#\/?/, "");
    var qi = raw.indexOf("?"), path = qi >= 0 ? raw.slice(0, qi) : raw, qs = qi >= 0 ? raw.slice(qi + 1) : "";
    var parts = path.split("/").filter(Boolean).map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    var query = {};
    qs.split("&").forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf("="), k = i >= 0 ? kv.slice(0, i) : kv, v = i >= 0 ? kv.slice(i + 1) : "";
      try { query[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { query[k] = v; }
    });
    return { parts: parts, query: query };
  }

  function render(keepScroll) {
    Speech.stop();
    session = null;
    route = parseHash();
    var top = route.parts[0] || "situationen";
    Object.keys(els.tabs).forEach(function (k) {
      if (k === top) els.tabs[k].setAttribute("aria-current", "page");
      else els.tabs[k].removeAttribute("aria-current");
    });
    if (els.search.value.trim()) { els.search.value = ""; runSearch(); }
    /* During an exercise, phones hide the page header so task and answers fit on one screen. */
    ROOT.classList.toggle("hy--session", top === "ueben" && !!route.parts[1]);
    clear(els.view);
    try {
      if (top === "situationen") {
        if (route.parts[1]) viewScenario(route.parts[1]); else viewHome();
      } else if (top === "baukasten") viewPatterns();
      else if (top === "aussprache") viewPronunciation();
      else if (top === "ueben") {
        if (route.parts[1] === "gespraech") viewChat(route.query.bereich || "");
        else if (route.parts[1]) viewSession(route.parts[1], route.query.bereich || "alle"); else viewPicker(route.query.bereich || "alle");
      } else {
        els.view.appendChild(msg("Diese Seite gibt es nicht. Hier geht es zu den Situationen:"));
        viewHome();
      }
    } catch (err) {
      clear(els.view);
      els.view.appendChild(msg("Beim Anzeigen ist ein Fehler aufgetreten. Bitte die Seite neu laden.", "hy-msg--warn"));
      if (global.console) global.console.error(err);
    }
    if (!keepScroll) settleScroll();
  }
  var firstRender = true;
  function settleScroll() {
    if (firstRender) { firstRender = false; return; }
    var r = ROOT.getBoundingClientRect();
    if (r.top < 0) {
      var y = (global.pageYOffset || document.documentElement.scrollTop) + r.top - 84;
      try { global.scrollTo({ top: y, behavior: REDUCED ? "auto" : "smooth" }); } catch (e) { global.scrollTo(0, y); }
    }
    var hd = els.view.querySelector("h2");
    if (hd) { hd.setAttribute("tabindex", "-1"); try { hd.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }

  function scrollPage(dy) {
    try { global.scrollBy({ top: dy, behavior: REDUCED ? "auto" : "smooth" }); } catch (e) { global.scrollBy(0, dy); }
  }
  /* Bring an element fully into view above the fixed tab bar that phones show at the bottom. */
  function revealAboveBar(el) {
    setTimeout(function () {
      if (!el || !el.getBoundingClientRect || !document.documentElement.contains(el)) return;
      var vh = global.innerHeight || document.documentElement.clientHeight, bar = 0;
      try {
        var tb = ROOT.querySelector(".hy-tabs");
        if (tb && global.getComputedStyle(tb).position === "fixed") bar = tb.getBoundingClientRect().height;
      } catch (e) { bar = 0; }
      var over = el.getBoundingClientRect().bottom + 14 - (vh - bar);
      if (over > 0) scrollPage(over);
    }, 40);
  }

  /* ---------- view: home (scenario grid) ---------- */
  function dailyPhrase() {
    if (!PHRASES.length) return null;
    var d = today();
    var i = ((d * 2654435761) >>> 0) % PHRASES.length;
    return PHRASES[i];
  }
  function viewHome() {
    var v = els.view;
    v.appendChild(h("h2", { class: "hy-h2 hy-visually-hidden", text: "Situationen" }));
    if (!SCENARIOS.length) {
      v.appendChild(msg("Die Lerninhalte konnten nicht geladen werden. Bitte die Seite neu laden.", "hy-msg--warn"));
      return;
    }
    var top = h("div", { class: "hy-hero" });
    var dp = dailyPhrase();
    if (dp) {
      top.appendChild(h("section", { class: "hy-daily", "aria-label": "Satz des Tages" }, [
        phraseCard(dp, { label: "Satz des Tages", link: true })
      ]));
    }
    var last = state.last && SCEN_BY_ID[state.last];
    var side = h("div", { class: "hy-hero__side" });
    if (last) {
      side.appendChild(h("a", { class: "hy-card hy-continue", href: "#/situationen/" + encodeURIComponent(last.id) }, [
        h("span", { class: "hy-eyebrow", text: "Weiterlernen" }),
        h("span", { class: "hy-continue__title" }, [h("span", { class: "hy-continue__icon", "aria-hidden": "true", text: last.icon }), last.title]),
        h("span", { class: "hy-continue__meta", text: learnedCount(last.phrases) + " von " + last.phrases.length + " Sätzen gelernt →" })
      ]));
    }
    var due = dueList().length;
    side.appendChild(h("a", { class: "hy-card hy-continue", href: due ? "#/ueben/karteikarten?bereich=faellig" : "#/ueben" }, [
      h("span", { class: "hy-eyebrow", text: "Wiederholen" }),
      h("span", { class: "hy-continue__title", text: due ? due + (due === 1 ? " Karte ist" : " Karten sind") + " fällig" : "Karteikarten & Quiz" }),
      h("span", { class: "hy-continue__meta", text: due ? "Jetzt wiederholen →" : "Zum Üben →" })
    ]));
    top.appendChild(side);
    v.appendChild(top);

    var grid = h("div", { class: "hy-grid" });
    SCENARIOS.forEach(function (sc) {
      var bar = h("div", { class: "hy-bar", "data-hy-progress": sc.id, "aria-hidden": "true" }, [h("div", { class: "hy-bar__fill" })]);
      var card = h("a", { class: "hy-card hy-scen", href: "#/situationen/" + encodeURIComponent(sc.id) }, [
        h("span", { class: "hy-scen__icon", "aria-hidden": "true", text: sc.icon }),
        h("span", { class: "hy-scen__title", text: sc.title }),
        h("span", { class: "hy-scen__label" }, [zhEl("span", sc.zh, "hy-scen__zh"), " ", pyEl("span", sc.py, "hy-scen__py")]),
        h("span", { class: "hy-scen__meta" }, [
          h("span", { text: sc.phrases.length + " Sätze" }), h("span", { class: "hy-scen__count" })
        ]),
        bar
      ]);
      grid.appendChild(card);
      setProgress(bar, sc);
    });
    v.appendChild(h("section", { class: "hy-section", "aria-label": "Alle Situationen" }, grid));
  }

  /* ---------- view: one scenario ---------- */
  function viewScenario(id) {
    var v = els.view, sc = SCEN_BY_ID[id];
    var back = h("a", { class: "hy-back", href: "#/situationen" }, [icon("back"), "Alle Situationen"]);
    v.appendChild(back);
    if (!sc) {
      v.appendChild(h("h2", { class: "hy-h2", text: "Situation nicht gefunden" }));
      v.appendChild(msg("Diese Situation gibt es (noch) nicht."));
      return;
    }
    state.last = sc.id; save();
    v.appendChild(h("header", { class: "hy-scenhead" }, [
      h("span", { class: "hy-scenhead__icon", "aria-hidden": "true", text: sc.icon }),
      h("div", {}, [
        h("h2", { class: "hy-h2", text: sc.title }),
        h("p", { class: "hy-scenhead__label" }, [zhEl("span", sc.zh), " ", pyEl("span", sc.py)])
      ]),
      h("a", { class: "hy-btn hy-btn--primary", href: "#/ueben?bereich=" + encodeURIComponent(sc.id), text: "Diese Situation üben" }),
      chatLink(sc)
    ]));
    if (sc.intro) v.appendChild(h("p", { class: "hy-intro", text: sc.intro }));

    if (sc.id === "zahlen") v.appendChild(numberMachine());

    var sec = h("section", { class: "hy-section" }, [sectionHead("Sätze (" + sc.phrases.length + ")")]);
    if (!sc.phrases.length) sec.appendChild(msg("Für diese Situation sind noch keine Sätze vorhanden."));
    var list = h("div", { class: "hy-list" });
    sc.phrases.forEach(function (p) { list.appendChild(phraseCard(p)); });
    sec.appendChild(list);
    v.appendChild(sec);

    if (sc.dialog) v.appendChild(dialogSection(sc.dialog));

    if (sc.tips.length) {
      var tips = h("ul", { class: "hy-tips" });
      sc.tips.forEach(function (t) { tips.appendChild(h("li", { text: t })); });
      v.appendChild(h("section", { class: "hy-section" }, [sectionHead("Gut zu wissen"), tips]));
    }
    v.appendChild(h("div", { class: "hy-footer-actions" }, [
      h("a", { class: "hy-btn hy-btn--primary", href: "#/ueben?bereich=" + encodeURIComponent(sc.id), text: "Diese Situation üben" }),
      chatLink(sc),
      h("a", { class: "hy-btn", href: "#/situationen", text: "Alle Situationen" })
    ]));
  }

  /* "Gespräch üben" for scenario sc (only with the AI feature, and only for scenarios with phrases). */
  function chatLink(sc) {
    if (!aiFeature() || !sc || !sc.phrases.length) return null;
    return h("a", { class: "hy-btn hy-chat__link", href: "#/ueben/gespraech?bereich=" + encodeURIComponent(sc.id) }, [icon("chat"), h("span", { class: "hy-btn__text", text: "Gespräch üben" })]);
  }

  function dialogSection(dialog) {
    var lineEls = [];
    var playAll = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-btn--small" }, [icon("play"), h("span", { class: "hy-btn__text", text: "Ganzen Dialog abspielen" })]);
    var playing = false;
    function reset() {
      playing = false;
      lineEls.forEach(function (l) { l.classList.remove("is-current"); });
      clear(playAll); append(playAll, [icon("play"), h("span", { class: "hy-btn__text", text: "Ganzen Dialog abspielen" })]);
      playAll.setAttribute("aria-pressed", "false");
    }
    playAll.setAttribute("aria-pressed", "false");
    playAll.addEventListener("click", function () {
      if (playing) { Speech.stop(); reset(); return; }
      playing = true;
      clear(playAll); append(playAll, [icon("stop"), h("span", { class: "hy-btn__text", text: "Stopp" })]);
      playAll.setAttribute("aria-pressed", "true");
      Speech.sequence(dialog.lines.map(function (l) { return l.zh; }), {
        onIndex: function (i) {
          lineEls.forEach(function (l, j) { l.classList.toggle("is-current", i === j); });
          var r = lineEls[i].getBoundingClientRect();
          if (r.top < 80 || r.bottom > (global.innerHeight || 800)) {
            try { lineEls[i].scrollIntoView({ block: "nearest", behavior: REDUCED ? "auto" : "smooth" }); } catch (e) { /* ignore */ }
          }
        },
        onstop: reset
      });
    });
    var chat = h("div", { class: "hy-chat" });
    var speakers = [];
    dialog.lines.forEach(function (l) {
      if (speakers.indexOf(l.who) < 0) speakers.push(l.who);
      var side = speakers.indexOf(l.who) % 2 === 0 ? "a" : "b";
      var el = h("div", { class: "hy-bubble hy-bubble--" + side }, [
        h("span", { class: "hy-bubble__who", "aria-label": "Sprecher " + l.who, text: l.who }),
        h("div", { class: "hy-bubble__body" }, [
          zhEl("p", l.zh, "hy-bubble__zh"), pyEl("p", l.py), deWrap(h("p", { class: "hy-de", text: l.de }))
        ]),
        playBtn(l.zh, { cls: "hy-bubble__play" })
      ]);
      lineEls.push(el);
      chat.appendChild(el);
    });
    return h("section", { class: "hy-section" }, [
      sectionHead("Dialog" + (dialog.title ? ": " + dialog.title : ""), playAll), chat
    ]);
  }

  function numberMachine() {
    var input = h("input", { type: "number", class: "hy-input hy-num__input", id: "hy-num", min: "0", max: "9999", step: "1", inputmode: "numeric", value: "88" });
    var zh = zhEl("p", "", "hy-num__zh");
    var py = h("p", { class: "hy-py hy-py--keep hy-num__py" });
    var err = h("p", { class: "hy-num__err", "aria-live": "polite" });
    var play = playBtn(function () { return zh.textContent; });
    var slow = playBtn(function () { return zh.textContent; }, { slow: true });
    function update() {
      var r = numberToChinese(input.value.trim());
      clear(py);
      if (!r) {
        zh.textContent = ""; err.textContent = "Bitte eine ganze Zahl von 0 bis 9999 eingeben.";
        play.disabled = slow.disabled = true;
        return;
      }
      err.textContent = "";
      zh.textContent = r.zh;
      var tmp = pyEl("span", r.py);
      while (tmp.firstChild) py.appendChild(tmp.firstChild);
      play.disabled = slow.disabled = false;
    }
    input.addEventListener("input", update);
    update();
    return h("section", { class: "hy-card hy-num", "aria-label": "Zahlen-Maschine" }, [
      h("div", { class: "hy-num__form" }, [
        h("h3", { class: "hy-h3", text: "Zahlen-Maschine" }),
        h("label", { for: "hy-num", class: "hy-label", text: "Zahl zwischen 0 und 9999 eingeben:" }),
        input
      ]),
      h("div", { class: "hy-num__out" }, [zh, py, err, h("div", { class: "hy-audio" }, [play, slow])])
    ]);
  }

  /* ---------- view: Satzbaukasten ---------- */
  /* splitTpl / compose: see the pure helpers above */
  function viewPatterns() {
    var v = els.view;
    v.appendChild(h("h2", { class: "hy-h2", text: "Satzbaukasten" }));
    v.appendChild(h("p", { class: "hy-intro", text: "Ein Satzrahmen, viele Sätze: Wählen Sie ein Wort aus und hören Sie den fertigen Satz. So lernen Sie Muster statt einzelner Vokabeln." }));
    if (!PATTERNS.length) { v.appendChild(msg("Der Satzbaukasten ist noch leer.")); return; }
    var list = h("div", { class: "hy-patterns" });
    PATTERNS.forEach(function (pt) { list.appendChild(patternCard(pt)); });
    v.appendChild(list);
  }
  function frameLine(tpl, cls, isZh, slotText) {
    var s = splitTpl(tpl);
    var el = isZh ? zhEl("p", "", cls) : h("p", { class: cls });
    append(el, [s[0], h("span", { class: "hy-slot", text: slotText }), s[1]]);
    return el;
  }
  function patternCard(pt) {
    var card = h("article", { class: "hy-card hy-pattern" });
    card.appendChild(h("h3", { class: "hy-h3", text: pt.title }));
    card.appendChild(h("div", { class: "hy-frame" }, [
      frameLine(pt.zh, "hy-frame__zh", true, "＿＿"),
      frameLine(pt.py, "hy-frame__py hy-py", false, "…"),
      frameLine(pt.de, "hy-frame__de", false, "…")
    ]));
    if (pt.explain) card.appendChild(h("p", { class: "hy-explain", text: pt.explain }));
    var out = h("div", { class: "hy-pattern__out", "aria-live": "polite" });
    var chips = h("div", { class: "hy-chips", role: "group", "aria-label": "Einsetzen" });
    var current = null;
    function show(f) {
      current = compose(pt, f);
      clear(out);
      var c = current.parts;
      var zh = zhEl("p", "", "hy-pattern__zh");
      append(zh, [c.zh[0], h("mark", { class: "hy-mark", text: f.zh }), c.zh[1]]);
      var py = h("p", { class: "hy-py" });
      append(py, [pyEl("span", c.py[0]), h("mark", { class: "hy-mark" }, pyEl("span", c.fpy)), pyEl("span", c.py[1])]);
      var de = h("p", { class: "hy-pattern__de" });
      append(de, [c.de[0], h("mark", { class: "hy-mark", text: c.fde }), c.de[1]]);
      out.appendChild(h("div", { class: "hy-pattern__text" }, [zh, py, de]));
      out.appendChild(audioPair(current.zh));
    }
    pt.fillers.forEach(function (f, i) {
      var b = h("button", { type: "button", class: "hy-fchip", "aria-pressed": i === 0 ? "true" : "false" }, [
        h("span", { class: "hy-fchip__top" }, [zhEl("span", f.zh, "hy-fchip__zh"), " ", pyEl("span", f.py, "hy-fchip__py")]),
        h("span", { class: "hy-fchip__de", text: f.de })
      ]);
      b.addEventListener("click", function () {
        Array.prototype.forEach.call(chips.children, function (c) { c.setAttribute("aria-pressed", c === b ? "true" : "false"); });
        show(f);
      });
      chips.appendChild(b);
    });
    card.appendChild(chips);
    card.appendChild(out);
    show(pt.fillers[0]);
    return card;
  }

  /* ---------- view: Aussprache ---------- */
  function contourSvg(contour) {
    var W = 64, H = 50;
    function y(l) { return 43 - (l - 1) * 9; }
    var s = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: "64", height: "50", class: "hy-contour", role: "img",
      "aria-label": Array.isArray(contour) ? "Tonverlauf " + contour.join("-") : "Neutraler Ton: kurz und leicht" });
    for (var l = 1; l <= 5; l++) {
      s.appendChild(svgEl("line", { x1: "4", x2: String(W - 4), y1: String(y(l)), y2: String(y(l)), class: "hy-contour__grid" }));
    }
    if (!Array.isArray(contour) || contour.length < 2) {
      s.appendChild(svgEl("circle", { cx: "32", cy: String(y(2.5)), r: "4.5", class: "hy-contour__dot" }));
      return s;
    }
    var pts = contour.map(function (lv, i) {
      return [10 + (44 * i) / (contour.length - 1), y(Math.max(1, Math.min(5, Number(lv) || 3)))];
    });
    var d = "M" + pts[0][0] + " " + pts[0][1];
    if (pts.length === 2) d += " L" + pts[1][0] + " " + pts[1][1];
    else {
      for (var i = 0; i < pts.length - 1; i++) {
        var p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
        var c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        var c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        d += " C" + c1.join(" ") + " " + c2.join(" ") + " " + p2.join(" ");
      }
    }
    s.appendChild(svgEl("path", { d: d, class: "hy-contour__line" }));
    var e = pts[pts.length - 1];
    s.appendChild(svgEl("circle", { cx: String(e[0]), cy: String(e[1]), r: "3", class: "hy-contour__end" }));
    return s;
  }
  function exampleRow(ex, careful) {
    var c = cleanItem(ex);
    if (!c) return null;
    return h("div", { class: "hy-ex" }, [
      zhEl("span", c.zh, "hy-ex__zh"), pyEl("span", c.py, "hy-ex__py hy-py--keep"), h("span", { class: "hy-ex__de", text: c.de }),
      h("span", { class: "hy-ex__play" }, playBtn(c.zh, { careful: careful }))
    ]);
  }
  function examples(list) {
    var box = h("div", { class: "hy-exlist" });
    (Array.isArray(list) ? list : []).forEach(function (ex) { var r = exampleRow(ex); if (r) box.appendChild(r); });
    return box.children.length ? box : null;
  }
  function viewPronunciation() {
    var v = els.view, P = PRON;
    v.appendChild(h("h2", { class: "hy-h2", text: "Aussprache" }));
    if (!P) { v.appendChild(msg("Der Ausspracheteil ist noch nicht verfügbar.")); return; }
    if (typeof P.intro === "string" && P.intro) v.appendChild(h("p", { class: "hy-intro", text: P.intro }));
    var nav = h("nav", { class: "hy-jump", "aria-label": "Abschnitte" });
    v.appendChild(nav);
    function addSection(id, title, content, extra) {
      if (!content) return;
      nav.appendChild(h("a", { href: "#/aussprache", "data-target": id, text: title }));
      v.appendChild(h("section", { class: "hy-section", id: id }, [sectionHead(title, extra), content]));
    }
    nav.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a[data-target]");
      if (!a) return;
      e.preventDefault();
      var t = document.getElementById(a.getAttribute("data-target"));
      if (t) {
        try { t.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" }); } catch (er) { t.scrollIntoView(); }
        var hd = t.querySelector("h3"); if (hd) { hd.setAttribute("tabindex", "-1"); try { hd.focus({ preventScroll: true }); } catch (er2) { /* ignore */ } }
      }
    });

    /* tones */
    var PP = pronParts(P);   /* same filters as speechTexts() */
    var tones = PP.tones;
    if (tones.length) {
      var grid = h("div", { class: "hy-tones" });
      var cards = [], seqTexts = [];
      tones.forEach(function (t) {
        var ex = cleanItem(t.example);
        var num = typeof t.num === "number" ? t.num : 0;
        var card = h("article", { class: "hy-card hy-tone hy-tone--" + num }, [
          h("div", { class: "hy-tone__top" }, [
            contourSvg(t.contour),
            h("div", {}, [
              h("p", { class: "hy-tone__name", text: str(t.name) }),
              h("p", { class: "hy-tone__mark hy-py hy-py--keep" }, h("span", { class: "hy-t" + num, text: str(t.mark) }))
            ])
          ]),
          t.shape ? h("p", { class: "hy-tone__shape", text: str(t.shape) }) : null,
          t.tip ? h("p", { class: "hy-tone__tip", text: str(t.tip) }) : null,
          ex ? exampleRow(ex, true) : null
        ]);
        cards.push(card);
        if (ex) seqTexts.push({ zh: ex.zh, py: ex.py, card: card });
        grid.appendChild(card);
      });
      var allBtn = null;
      if (seqTexts.length > 1) {
        allBtn = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-btn--small", "aria-pressed": "false" }, [icon("play"), h("span", { class: "hy-btn__text", text: "Alle Töne nacheinander" })]);
        var on = false;
        var resetAll = function () {
          on = false; allBtn.setAttribute("aria-pressed", "false");
          cards.forEach(function (c) { c.classList.remove("is-current"); });
          clear(allBtn); append(allBtn, [icon("play"), h("span", { class: "hy-btn__text", text: "Alle Töne nacheinander" })]);
        };
        allBtn.addEventListener("click", function () {
          if (on) { Speech.stop(); resetAll(); return; }
          on = true; allBtn.setAttribute("aria-pressed", "true");
          clear(allBtn); append(allBtn, [icon("stop"), h("span", { class: "hy-btn__text", text: "Stopp" })]);
          Speech.sequence(seqTexts.map(function (s) { return s.zh; }), {
            careful: true,
            onIndex: function (i) { cards.forEach(function (c) { c.classList.toggle("is-current", c === seqTexts[i].card); }); },
            onstop: resetAll
          });
        });
      }
      var row = h("p", { class: "hy-series" }, seqTexts.map(function (s) {
        return h("span", { class: "hy-series__item" }, [zhEl("span", s.zh), pyEl("span", s.py, "hy-series__py hy-py--keep")]);
      }));
      addSection("hy-p-toene", "Die vier Töne (und der neutrale)", h("div", {}, [grid, seqTexts.length > 1 ? row : null]), allBtn);
    }

    /* pairs */
    var pairs = PP.pairs;
    if (pairs.length) {
      var pl = h("div", { class: "hy-pairs" });
      pairs.forEach(function (p) {
        function half(x, tag) {
          var c = cleanItem(x);
          return h("div", { class: "hy-pair__half" }, [
            h("span", { class: "hy-pair__tag", "aria-hidden": "true", text: tag }),
            zhEl("p", c.zh, "hy-pair__zh"), pyEl("p", c.py, "hy-py--keep"), h("p", { class: "hy-pair__de", text: c.de }),
            playBtn(c.zh, { careful: true })
          ]);
        }
        pl.appendChild(h("article", { class: "hy-card hy-pair" }, [
          h("div", { class: "hy-pair__halves" }, [half(p.a, "A"), half(p.b, "B")]),
          p.note ? h("p", { class: "hy-note" }, [h("span", { class: "hy-note__icon", "aria-hidden": "true", text: "💡" }), h("span", { text: str(p.note) })]) : null
        ]));
      });
      addSection("hy-p-paare", "Ein Ton macht den Unterschied", pl);
    }

    /* sounds */
    var groups = PP.groups;
    groups.forEach(function (g, gi) {
      var box = h("div", {});
      if (g.intro) box.appendChild(h("p", { class: "hy-explain", text: str(g.intro) }));
      var gl = h("div", { class: "hy-sounds" });
      g.items.forEach(function (it) {
        if (!it || typeof it !== "object") return;
        gl.appendChild(h("article", { class: "hy-card hy-sound" }, [
          h("p", { class: "hy-sound__letter", text: str(it.py) }),
          it.like ? h("p", { class: "hy-sound__like" }, [h("span", { class: "hy-sound__k", text: "klingt " }), str(it.like)]) : null,
          it.warn ? h("p", { class: "hy-sound__warn" }, [h("span", { "aria-hidden": "true", text: "⚠ " }), str(it.warn)]) : null,
          examples(it.examples)
        ]));
      });
      box.appendChild(gl);
      addSection("hy-p-laute-" + gi, str(g.title) || "Laute", box);
    });

    /* rules */
    var rules = PP.rules;
    if (rules.length) {
      var rl = h("div", { class: "hy-rules" });
      rules.forEach(function (r) {
        rl.appendChild(h("article", { class: "hy-card hy-rule" }, [
          h("h4", { class: "hy-h4", text: str(r.title) }),
          r.text ? h("p", { text: str(r.text) }) : null,
          examples(r.examples)
        ]));
      });
      addSection("hy-p-regeln", "Regeln", rl);
    }
  }

  /* ---------- view: practice picker ---------- */
  var MODE_INFO = {
    karteikarten: { title: "Karteikarten", icon: "🗂️", desc: "Selbst abfragen mit Wiederholung nach dem Karteikasten-Prinzip." },
    auswahl: { title: "Multiple Choice", icon: "✅", desc: "Den passenden Satz aus vier Möglichkeiten wählen – in beide Richtungen." },
    hoeren: { title: "Hörverstehen", icon: "🎧", desc: "Nur hören, nicht lesen: Was wurde gesagt?" },
    satzbau: { title: "Satz bauen", icon: "🧩", desc: "Die Wörter in die chinesische Reihenfolge bringen." },
    toene: { title: "Töne hören", icon: "🎵", desc: "Welcher Ton war das? Gehört zur Aussprache, unabhängig vom Bereich." }
  };
  function scopeLabel(scope) {
    if (scope === "alle") return "Alle Situationen";
    if (scope === "favoriten") return "Favoriten";
    if (scope === "faellig") return "Fällige Karten";
    return SCEN_BY_ID[scope] ? SCEN_BY_ID[scope].title : "Alle Situationen";
  }
  function scopePhrases(scope) {
    if (scope === "favoriten") return PHRASES.filter(function (p) { return state.fav[p.id]; });
    if (scope === "faellig") return dueList();
    if (SCEN_BY_ID[scope]) return SCEN_BY_ID[scope].phrases.slice();
    return PHRASES.slice();
  }
  function toneItems() {
    var P = PRON, out = [], seen = {};
    if (!P) return out;
    function add(x) {
      var c = cleanItem(x);
      if (!c || stripPunct(c.zh).length !== 1) return;
      var py = c.py.trim().toLowerCase();
      if (!/^[a-zü\u00C0-\u024F]+$/.test(nfc(py))) return;
      if (toneOf(py) < 1 || syllableCount(py) !== 1) return;
      var k = c.zh + "|" + py;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ zh: c.zh, py: py, de: c.de });
    }
    (Array.isArray(P.tones) ? P.tones : []).forEach(function (t) { if (t) add(t.example); });
    (Array.isArray(P.pairs) ? P.pairs : []).forEach(function (p) { if (p) { add(p.a); add(p.b); } });
    return out;
  }
  function modePool(mode, scope) {
    if (mode === "toene") return toneItems();
    var pool = scopePhrases(scope);
    if (mode === "satzbau") pool = pool.filter(wordsValid);
    return pool;
  }
  function viewPicker(scope) {
    var v = els.view;
    if (!(scope === "alle" || scope === "favoriten" || scope === "faellig" || SCEN_BY_ID[scope])) scope = "alle";
    v.appendChild(h("h2", { class: "hy-h2", text: "Üben" }));
    v.appendChild(h("p", { class: "hy-intro", text: "Kurze Runden mit bis zu 12 Aufgaben. Richtige Antworten bringen eine Karte im Karteikasten weiter, Fehler holen sie zurück in Fach 1." }));
    if (!PHRASES.length) { v.appendChild(msg("Es sind noch keine Lerninhalte geladen.")); return; }
    var sel = h("select", { class: "hy-input hy-select", id: "hy-scope" });
    var favN = PHRASES.filter(function (p) { return state.fav[p.id]; }).length, dueN = dueList().length;
    [["alle", "Alle Situationen (" + PHRASES.length + ")"]].concat(SCENARIOS.map(function (sc) {
      return [sc.id, (sc.icon ? sc.icon + " " : "") + sc.title + " (" + sc.phrases.length + ")"];
    })).concat([["favoriten", "★ Favoriten (" + favN + ")"], ["faellig", "Fällige Karten (" + dueN + ")"]]).forEach(function (o) {
      var opt = h("option", { value: o[0], text: o[1] });
      if (o[0] === scope) opt.selected = true;
      sel.appendChild(opt);
    });
    v.appendChild(h("div", { class: "hy-scope" }, [h("label", { for: "hy-scope", class: "hy-label", text: "Bereich" }), sel]));
    var grid = h("div", { class: "hy-modes" });
    v.appendChild(grid);
    function fill() {
      clear(grid);
      MODES.forEach(function (m) {
        var info = MODE_INFO[m], n = modePool(m, scope).length;
        var ok = n > 0;
        var count = m === "toene" ? n + " Silben" : n + (n === 1 ? " Satz" : " Sätze") + " im Bereich";
        if (!ok) {
          count = m === "toene" ? "Keine Hörbeispiele vorhanden"
            : scope === "favoriten" ? "Noch keine Favoriten markiert"
            : scope === "faellig" ? "Heute ist nichts fällig" : "Keine passenden Sätze";
        }
        var inner = [
          h("span", { class: "hy-mode__icon", "aria-hidden": "true", text: info.icon }),
          h("span", { class: "hy-mode__title", text: info.title }),
          h("span", { class: "hy-mode__desc", text: info.desc }),
          h("span", { class: "hy-mode__count", text: count })
        ];
        grid.appendChild(ok
          ? h("a", { class: "hy-card hy-mode", href: "#/ueben/" + m + "?bereich=" + encodeURIComponent(scope) }, inner)
          : h("div", { class: "hy-card hy-mode is-disabled", "aria-disabled": "true" }, inner));
      });
      if (aiFeature()) {
        var csc = chatScenario(scope);
        grid.appendChild(h("a", { class: "hy-card hy-mode hy-mode--chat", href: "#/ueben/gespraech" + (csc ? "?bereich=" + encodeURIComponent(csc.id) : "") }, [
          h("span", { class: "hy-mode__icon", "aria-hidden": "true", text: "💬" }),
          h("span", { class: "hy-mode__title", text: "Gespräch" }),
          h("span", { class: "hy-mode__desc", text: "Die KI spielt Ihr Gegenüber, Sie antworten auf Chinesisch – mit Korrektur." }),
          h("span", { class: "hy-mode__count", text: csc ? "Situation: " + csc.title : "Situation auswählen" })
        ]));
      }
    }
    sel.addEventListener("change", function () {
      scope = sel.value;
      try { global.history.replaceState(null, "", "#/ueben?bereich=" + encodeURIComponent(scope)); } catch (e) { /* ignore */ }
      fill();
    });
    fill();
  }

  /* ---------- view: role-play conversation with the AI ("Gespräch üben") ---------- */
  /* Nothing of a conversation is stored: it lives in this view and is gone when the view is left. */
  function chatScenario(id) {
    var sc = SCEN_BY_ID[id];
    return sc && sc.phrases.length ? sc : null;
  }
  /* Scroll so that `tail` (input row or end card) is visible above the phone tab bar, without pushing
     the head bubble under the site header. heads: candidates, most wanted first (the learner's message
     with its correction, then the newest reply); the first one that fits together with tail is kept in view. */
  function revealChat(heads, tail) {
    setTimeout(function () {
      heads = [].concat(heads).filter(Boolean);
      if (!heads.length || !tail || !tail.getBoundingClientRect || !document.documentElement.contains(tail)) return;
      var vh = global.innerHeight || document.documentElement.clientHeight, bar = 0, top = 12;
      try {
        var tb = ROOT.querySelector(".hy-tabs");
        if (tb && global.getComputedStyle(tb).position === "fixed") bar = tb.getBoundingClientRect().height;
        var mh = document.querySelector(".masthead");
        if (mh) {
          var pos = global.getComputedStyle(mh).position;
          if (pos === "fixed" || pos === "sticky") top = Math.max(top, mh.getBoundingClientRect().bottom + 8);
        }
      } catch (e) { /* keep the defaults */ }
      var tr = tail.getBoundingClientRect(), room = vh - bar - top - 14, head = heads[heads.length - 1];
      for (var i = 0; i < heads.length; i++) {
        if (tr.bottom - heads[i].getBoundingClientRect().top <= room) { head = heads[i]; break; }
      }
      var hr = head.getBoundingClientRect();
      var over = tr.bottom + 14 - (vh - bar);
      if (over > 0) scrollPage(Math.max(0, Math.min(over, hr.top - top)));
      else if (hr.top < top) scrollPage(hr.top - top);
    }, 40);
  }

  function viewChat(scope) {
    var v = els.view;
    var sc = chatScenario(scope);
    v.appendChild(h("a", { class: "hy-back", href: "#/ueben" + (sc ? "?bereich=" + encodeURIComponent(sc.id) : "") }, [icon("back"), "Übersicht"]));
    if (!aiFeature()) {
      v.appendChild(h("h2", { class: "hy-h2", text: "Gespräch üben" }));
      v.appendChild(msg("Gespräche mit der KI sind hier nicht verfügbar."));
      v.appendChild(h("a", { class: "hy-btn", href: "#/ueben", text: "Zur Übersicht" }));
      return;
    }
    if (!sc) {
      v.appendChild(h("h2", { class: "hy-h2", text: "Gespräch üben" }));
      v.appendChild(h("p", { class: "hy-intro", text: "Die KI spielt Ihr Gegenüber in einer Alltagssituation – Kellner, Taxifahrerin, Kollege … Sie bekommen eine kleine Aufgabe und antworten auf Chinesisch, in Schriftzeichen oder Pinyin. Zu jeder Antwort gibt es eine kurze Korrektur. Bitte wählen Sie eine Situation:" }));
      var pick = h("div", { class: "hy-chatpick" });
      SCENARIOS.forEach(function (x) {
        if (!x.phrases.length) return;
        pick.appendChild(h("a", { class: "hy-card hy-chatpick__item", href: "#/ueben/gespraech?bereich=" + encodeURIComponent(x.id) }, [
          h("span", { class: "hy-chatpick__icon", "aria-hidden": "true", text: x.icon }), h("span", { class: "hy-chatpick__title", text: x.title })
        ]));
      });
      v.appendChild(pick);
      return;
    }

    var s = { mode: "gespraech", onKey: null, redraw: null };
    session = s;
    var cur = null;            /* the conversation on screen; a reply for any other one is ignored */
    var sentOnce = false;      /* the keyboard hint is shown until the first message is sent */
    var uid = 0;

    /* ---- header ---- */
    var sceneEl = h("p", { class: "hy-chat__scene", hidden: true });
    var taskText = h("span", { class: "hy-chat__tasktext" });
    var taskEl = h("div", { class: "hy-chat__task", hidden: true }, [h("strong", { text: "Ihre Aufgabe: " }), taskText]);
    var countEl = h("p", { class: "hy-chat__count" });
    v.appendChild(h("div", { class: "hy-session__head hy-chat__head" }, [
      h("div", {}, [
        h("span", { class: "hy-eyebrow", text: "Gespräch üben" }),
        h("h2", { class: "hy-h2", text: sc.title })
      ]),
      countEl
    ]));
    var top = h("div", { class: "hy-chat__top", hidden: true }, [h("p", { class: "hy-ai__mark", text: AI_MSG.markChat }), sceneEl, taskEl]);
    var consentHost = h("div", { class: "hy-chat__consent" });
    var log = h("div", { class: "hy-chat hy-chat--live", role: "log", "aria-label": "Gesprächsverlauf" });
    var statusEl = h("div", { class: "hy-chat__status", "aria-live": "polite" });

    /* ---- hints ---- */
    var hintId = "hy-chat-hints";
    var hintBtn = h("button", { type: "button", class: "hy-btn hy-btn--small hy-ai__btn hy-chat__hintbtn", "aria-expanded": "false", "aria-controls": hintId, text: "Tipp zeigen" });
    var hintPanel = h("div", { class: "hy-ai hy-chat__hints", id: hintId, hidden: true });
    var hintBox = h("div", { class: "hy-chat__hintbox", hidden: true }, [hintBtn, hintPanel]);
    hintBtn.addEventListener("click", function () {
      var open = hintPanel.hidden;
      hintPanel.hidden = !open;
      hintBtn.setAttribute("aria-expanded", open ? "true" : "false");
      hintBtn.textContent = open ? "Tipp ausblenden" : "Tipp zeigen";
    });

    /* ---- input (same field as the typed flashcard answer) ---- */
    var inputId = "hy-chat-input";
    var input = h("input", {
      type: "text", id: inputId, class: "hy-input hy-answer__input", lang: "zh-CN", placeholder: "汉字 (hànzì) oder Pinyin",
      autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "send",
      maxlength: String(CHAT_INPUT_MAX + 50), "aria-describedby": inputId + "-hint"
    });
    var sendBtn = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-answer__check", text: "Senden" });
    var kbHint = h("p", { class: "hy-answer__hint", id: inputId + "-hint", text: "Schriftzeichen oder Pinyin, Töne freiwillig (nǐ hǎo oder ni3 hao3). Eine chinesische Tastatur lässt sich in den Einstellungen Ihres Geräts hinzufügen." });
    var inputBox = h("div", { class: "hy-answer hy-chat__input", hidden: true }, [
      h("label", { class: "hy-label hy-answer__label", for: inputId, text: "Ihre Antwort auf Chinesisch" }),
      h("div", { class: "hy-answer__row" }, [input, sendBtn]),
      kbHint
    ]);
    var composing = false;
    input.addEventListener("compositionstart", function () { composing = true; });
    input.addEventListener("compositionend", function () { composing = false; });
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229 || composing) return;   /* Enter that confirms an IME candidate */
      if (e.key === "Enter") { e.preventDefault(); send(); }
    });
    sendBtn.addEventListener("click", function () { send(); });

    var endHost = h("div", { class: "hy-chat__endhost" });
    append(v, [top, consentHost, log, statusEl, hintBox, inputBox, endHost]);

    function live() { return session === s; }
    function updateCount() {
      var n = cur ? cur.turns : 0;
      countEl.textContent = n + " / " + CHAT_TURNS;
      countEl.setAttribute("aria-label", "Antworten: " + n + " von " + CHAT_TURNS);
    }
    function setBusy(on) {
      if (cur) cur.busy = on;
      input.disabled = on;
      sendBtn.disabled = on;
      if (on) aiStatus(statusEl, "… schreibt", "is-busy");
      else clear(statusEl);
    }
    function focusInput() {
      if (inputBox.hidden || input.disabled) return;
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    }
    function setHints(list) {
      clear(hintPanel);
      hintPanel.hidden = true;
      hintBtn.setAttribute("aria-expanded", "false");
      hintBtn.textContent = "Tipp zeigen";
      hintBox.hidden = !list.length;
      if (!list.length) return;
      hintPanel.appendChild(h("p", { class: "hy-ai__sub", text: list.length === 1 ? "Das könnten Sie sagen" : "Das könnten Sie zum Beispiel sagen" }));
      hintPanel.appendChild(h("div", { class: "hy-ai__examples" }, list.map(function (x) {
        var take = h("button", { type: "button", class: "hy-btn hy-btn--small hy-chat__take", "aria-label": "„" + x.zh + "“ ins Eingabefeld übernehmen", text: "Übernehmen" });
        take.addEventListener("click", function () {
          if (!cur || cur.busy || inputBox.hidden) return;
          input.value = x.zh;      /* the learner still sends it themselves */
          focusInput();
        });
        return h("div", { class: "hy-ai__ex hy-chat__hint" }, [aiZhBlock(x.zh, x.py), h("p", { class: "hy-ai__de", text: x.de }), take]);
      })));
    }
    function botBubble(item) {
      uid++;
      var deId = "hy-chat-de-" + uid;
      var body = h("div", { class: "hy-bubble__body" }, [zhEl("p", item.zh, "hy-bubble__zh")]);
      if (aiPinyinOk(item.zh, item.py)) body.appendChild(pyEl("p", item.py));
      var de = h("p", { class: "hy-chat__de", id: deId, text: item.de, hidden: true });
      var tr = h("button", { type: "button", class: "hy-btn hy-btn--small hy-btn--ghost hy-chat__tr", "aria-expanded": "false", "aria-controls": deId, text: "Übersetzung" });
      tr.addEventListener("click", function () {
        de.hidden = !de.hidden;
        tr.setAttribute("aria-expanded", de.hidden ? "false" : "true");
      });
      var tools = h("div", { class: "hy-chat__tools" }, [tr]);
      if (Speech.hasClip(item.zh) || Speech.hasVoice()) tools.appendChild(playBtn(item.zh, { cls: "hy-chat__play" }));
      append(body, [tools, de]);
      var el = h("div", { class: "hy-bubble hy-bubble--a hy-chat__bot" }, [
        h("span", { class: "hy-bubble__who", "aria-label": "Gegenüber", text: "KI" }), body
      ]);
      log.appendChild(el);
      return el;
    }
    function myBubble(text) {
      var fb = h("div", { class: "hy-chat__fb" });
      var el = h("div", { class: "hy-bubble hy-bubble--b hy-chat__me is-pending" }, [
        h("span", { class: "hy-bubble__who", "aria-label": "Sie", text: "Sie" }),
        h("div", { class: "hy-bubble__body" }, [h("p", { class: "hy-chat__mine", lang: hasCJK(text) ? "zh-Hans" : null, text: text }), fb])
      ]);
      log.appendChild(el);
      return { el: el, fb: fb };
    }
    function showFeedback(host, text, f) {
      clear(host);
      if (!f) return;
      if (f.ok) {
        host.appendChild(h("p", { class: "hy-chat__ok" }, [icon("check"), h("span", { text: "Verständlich." })]));
        if (f.note) host.appendChild(h("p", { class: "hy-chat__note", text: f.note }));
      } else {
        host.appendChild(h("p", { class: "hy-chat__note is-bad", text: f.note || "Das war noch nicht ganz richtig." }));
      }
      if (f.better && stripPunct(f.better) !== stripPunct(text)) {
        host.appendChild(h("p", { class: "hy-ai__label", text: f.ok ? (hasCJK(text) ? "Noch besser:" : "In Schriftzeichen:") : "Besser:" }));
        host.appendChild(aiZhBlock(f.better, f.betterPy));
      }
    }
    function endCard(c, done) {
      inputBox.hidden = true;
      hintBox.hidden = true;
      clear(endHost);
      var again = h("button", { type: "button", class: "hy-btn hy-btn--primary", text: "Neues Gespräch" });
      again.addEventListener("click", function () { begin(); });
      var card = h("div", { class: "hy-card hy-result hy-chat__end" + (done ? " is-done" : "") }, [
        h("p", { class: "hy-chat__endtitle", text: done ? "Geschafft!" : "Das Gespräch ist zu Ende." }),
        h("p", { class: "hy-chat__endtext", text: done ? "Aufgabe erfüllt: " + c.task
          : "Sie haben alle " + CHAT_TURNS + " Antworten geschrieben – die Aufgabe ist noch offen. Versuchen Sie es mit einem neuen Gespräch. Die Aufgabe war: " + c.task }),
        h("div", { class: "hy-footer-actions" }, [again, h("a", { class: "hy-btn", href: "#/situationen/" + encodeURIComponent(sc.id), text: "Zur Situation" })])
      ]);
      endHost.appendChild(card);
      try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); }
      return card;
    }
    function failed(r, retry) {
      clear(statusEl);
      statusEl.appendChild(h("p", { class: "hy-ai__status is-quiet", text: r && !r.ok ? aiErrorText(r) : AI_MSG.offline }));
      if (retry) {
        var b = h("button", { type: "button", class: "hy-btn hy-btn--small hy-ai__btn", text: "Erneut versuchen" });
        b.addEventListener("click", retry);
        statusEl.appendChild(h("div", { class: "hy-ai__btns" }, b));
      }
    }

    /* ---- conversation ---- */
    function begin() {
      if (!live()) return;
      cur = null;
      clear(log); clear(endHost); clear(statusEl); clear(consentHost);
      top.hidden = true; sceneEl.hidden = true; taskEl.hidden = true;
      inputBox.hidden = true; hintBox.hidden = true;
      input.value = ""; input.disabled = false; sendBtn.disabled = false;
      updateCount();
      if (state.settings.ai !== true) {
        aiConsent(consentHost, start, function () {
          var again = h("button", { type: "button", class: "hy-btn hy-btn--small hy-ai__btn", text: "KI-Hilfe aktivieren" });
          again.addEventListener("click", begin);
          append(consentHost, [
            h("p", { class: "hy-ai__status is-quiet", text: "Ohne KI-Hilfe ist ein Gespräch nicht möglich." }),
            h("div", { class: "hy-ai__btns" }, [again, h("a", { class: "hy-btn hy-btn--small", href: "#/situationen/" + encodeURIComponent(sc.id), text: "Zur Situation" })])
          ]);
        });
        return;
      }
      start();
    }
    function start() {
      if (!live()) return;
      var c = cur = { task: "", scene: "", msgs: [], turns: 0, busy: false, done: false };
      top.hidden = false;
      setBusy(true);
      aiCall("chat", { scenario: sc.id, task: "", messages: [] }).then(function (r) {
        if (!live() || cur !== c) return;
        setBusy(false);
        var d = r.ok ? aiChatData(r.data, true) : null;
        if (!d) { failed(r, start); return; }
        c.scene = d.scene; c.task = d.task;
        sceneEl.textContent = d.scene; sceneEl.hidden = false;
        taskText.textContent = d.task; taskEl.hidden = false;
        var b = botBubble(d.reply);
        c.msgs.push({ role: "assistant", text: d.reply.zh });
        setHints(d.hints);
        inputBox.hidden = false;
        focusInput();
        revealChat(b, inputBox);
      });
    }
    function send() {
      var c = cur;
      if (!live() || !c || c.busy || c.done || c.turns >= CHAT_TURNS || inputBox.hidden) return;
      var text = String(input.value || "").replace(/^\s+|\s+$/g, "");
      if (!text) { aiStatus(statusEl, "Bitte schreiben Sie zuerst etwas auf Chinesisch.", "is-quiet"); focusInput(); return; }
      if (text.length > CHAT_INPUT_MAX) { aiStatus(statusEl, "Bitte höchstens " + CHAT_INPUT_MAX + " Zeichen.", "is-quiet"); focusInput(); return; }
      var mine = myBubble(text);
      var msgs = c.msgs.concat([{ role: "user", text: text }]);
      setBusy(true);
      revealChat(mine.el, statusEl);
      aiCall("chat", {
        scenario: sc.id, task: c.task,
        messages: msgs.map(function (m) { return { role: m.role, text: m.text }; })
      }).then(function (r) {
        if (!live() || cur !== c) return;    /* the learner has left or started over */
        setBusy(false);
        var d = r.ok ? aiChatData(r.data, false) : null;
        if (!d) {
          if (mine.el.parentNode) mine.el.parentNode.removeChild(mine.el);
          failed(r, null);                   /* the text is still in the input field */
          focusInput();
          return;
        }
        mine.el.classList.remove("is-pending");
        showFeedback(mine.fb, text, d.feedback);
        c.msgs = msgs.concat([{ role: "assistant", text: d.reply.zh }]);
        c.turns++;
        updateCount();
        var b = botBubble(d.reply);
        input.value = "";
        if (!sentOnce) { sentOnce = true; kbHint.hidden = true; }
        /* the end card (with its buttons) matters more than the learner's own bubble */
        if (d.done) { c.done = true; revealChat(b, endCard(c, true)); return; }
        if (c.turns >= CHAT_TURNS) { revealChat(b, endCard(c, false)); return; }
        setHints(d.hints);
        focusInput();
        revealChat([mine.el, b], inputBox);
      });
    }
    begin();
  }

  /* ---------- practice sessions ---------- */
  var SESSION_LEN = 12;
  function distractors(answer, n, key, sameFirst) {
    var seen = {}; seen[answer[key]] = 1; seen["zh:" + answer.zh] = 1;
    var out = [];
    function take(list) {
      shuffle(list).forEach(function (p) {
        if (out.length >= n || p === answer) return;
        if (!p[key] || seen[p[key]] || seen["zh:" + p.zh]) return;
        seen[p[key]] = 1; seen["zh:" + p.zh] = 1;
        out.push(p);
      });
    }
    if (sameFirst && answer.scenario) take(answer.scenario.phrases);
    take(PHRASES);
    return out;
  }

  function viewSession(mode, scope) {
    var v = els.view;
    if (MODES.indexOf(mode) < 0) {
      v.appendChild(h("h2", { class: "hy-h2", text: "Übung nicht gefunden" }));
      v.appendChild(h("a", { class: "hy-btn", href: "#/ueben", text: "Zur Übersicht" }));
      return;
    }
    if (!(scope === "alle" || scope === "favoriten" || scope === "faellig" || SCEN_BY_ID[scope])) scope = "alle";
    var info = MODE_INFO[mode];
    var backHref = "#/ueben?bereich=" + encodeURIComponent(scope);
    v.appendChild(h("a", { class: "hy-back", href: backHref }, [icon("back"), "Übersicht"]));
    var headRow = h("div", { class: "hy-session__head" }, [
      h("div", {}, [
        h("h2", { class: "hy-h2", text: info.title }),
        h("p", { class: "hy-session__scope", text: mode === "toene" ? "Hörbeispiele aus dem Ausspracheteil" : "Bereich: " + scopeLabel(scope) })
      ])
    ]);
    v.appendChild(headRow);

    var pool = modePool(mode, scope);
    var items;
    if (mode === "karteikarten") {
      var t = today();
      var due = pool.filter(function (p) { return isDue(state.box[p.id], t); })
        .sort(function (a, b) { return state.box[a.id].d - state.box[b.id].d; });
      var fresh = pool.filter(function (p) { return !state.box[p.id]; });
      var rest = scope === "faellig" ? [] : shuffle(pool.filter(function (p) { return state.box[p.id] && !isDue(state.box[p.id], t); }));
      items = due.concat(fresh, rest).slice(0, SESSION_LEN);
    } else {
      items = shuffle(pool).slice(0, SESSION_LEN);
    }
    if (!items.length) {
      v.appendChild(msg(mode === "toene" ? "Es gibt noch keine Hörbeispiele für diese Übung."
        : scope === "favoriten" ? "Sie haben noch keine Favoriten markiert. Tippen Sie bei einem Satz auf den Stern."
        : scope === "faellig" ? "Heute ist keine Karte fällig. Gut gemacht!" : "In diesem Bereich gibt es keine passenden Sätze."));
      v.appendChild(h("a", { class: "hy-btn", href: backHref, text: "Zurück" }));
      return;
    }

    if (mode === "karteikarten") {
      var seg = h("div", { class: "hy-seg", role: "group", "aria-label": "Richtung" });
      var bDe = h("button", { type: "button", class: "hy-seg__btn", text: "Deutsch → Chinesisch" });
      var bZh = h("button", { type: "button", class: "hy-seg__btn", text: "Chinesisch → Deutsch" });
      var syncDir = function () {
        bDe.setAttribute("aria-pressed", state.fcDir === "de" ? "true" : "false");
        bZh.setAttribute("aria-pressed", state.fcDir === "zh" ? "true" : "false");
      };
      bDe.addEventListener("click", function () { state.fcDir = "de"; save(); syncDir(); if (s.redraw) s.redraw(); });
      bZh.addEventListener("click", function () { state.fcDir = "zh"; save(); syncDir(); if (s.redraw) s.redraw(); });
      syncDir();
      append(seg, [bDe, bZh]);
      headRow.appendChild(seg);
    }

    var progText = h("span", { class: "hy-progress__text" });
    var progFill = h("div", { class: "hy-bar__fill" });
    var prog = h("div", { class: "hy-progress" }, [progText, h("div", { class: "hy-bar", "aria-hidden": "true" }, progFill)]);
    var stage = h("div", { class: "hy-stage" });
    var live = h("div", { class: "hy-feedback", "aria-live": "polite", role: "status" });
    append(v, [prog, stage, live]);

    var s = { mode: mode, scope: scope, items: items, i: 0, score: 0, mistakes: [], onKey: null, redraw: null };
    session = s;

    var api = {
      feedback: function (ok, text, extra) {
        clear(live);
        live.className = "hy-feedback " + (ok ? "is-ok" : "is-bad");
        append(live, [h("strong", { text: ok ? "Richtig! " : "Leider falsch. " }), text || "", extra || null]);
      },
      result: function (ok, item) {
        if (ok) s.score++; else s.mistakes.push(item);
      },
      nextButton: function (container) {
        var last = s.i + 1 >= s.items.length;
        var b = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-next", text: last ? "Ergebnis anzeigen" : "Weiter" });
        b.addEventListener("click", function () { api.next(); });
        container.appendChild(b);
        try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); }
        revealAboveBar(b);
        return b;
      },
      next: function () { s.i++; show(true); }
    };

    function show(focusStage) {
      if (session !== s) return;
      clear(stage); clear(live); live.className = "hy-feedback";
      s.onKey = null; s.redraw = null;
      if (s.i >= s.items.length) { finish(); return; }
      progText.textContent = "Aufgabe " + (s.i + 1) + " von " + s.items.length;
      progFill.style.width = Math.round(100 * s.i / s.items.length) + "%";
      RENDER[mode](s.items[s.i], stage, api, s);
      if (focusStage) {
        var f = stage.querySelector("[data-autofocus]") || stage.querySelector("button");
        if (f) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
        /* back to the task if the previous answer scrolled the page down (phones) */
        var top = prog.getBoundingClientRect().top;
        if (top < 70) scrollPage(top - 96);
      }
    }
    function finish() {
      progText.textContent = "Fertig";
      progFill.style.width = "100%";
      var n = s.items.length, pct = Math.round(100 * s.score / n);
      var verdict = pct === 100 ? "Perfekt!" : pct >= 75 ? "Sehr gut!" : pct >= 50 ? "Gut – dranbleiben!" : "Weiter üben – das wird!";
      var box = h("div", { class: "hy-card hy-result" }, [
        h("p", { class: "hy-result__score" }, [h("strong", { text: s.score + " von " + n }), " richtig"]),
        h("p", { class: "hy-result__verdict", text: verdict }),
        h("div", { class: "hy-bar hy-bar--big", "aria-hidden": "true" }, h("div", { class: "hy-bar__fill", style: "width:" + pct + "%" }))
      ]);
      stage.appendChild(box);
      if (s.mistakes.length) {
        var ml = h("div", { class: "hy-list" });
        s.mistakes.forEach(function (p) {
          ml.appendChild(phraseCard({ zh: p.zh, py: p.py, de: p.de, lit: p.lit, words: [] }, { compact: true, actions: false }));
        });
        stage.appendChild(h("section", { class: "hy-section" }, [sectionHead(s.mistakes.length === 1 ? "Das sollten Sie wiederholen" : "Diese " + s.mistakes.length + " sollten Sie wiederholen"), ml]));
      }
      var again = h("button", { type: "button", class: "hy-btn hy-btn--primary", text: "Nochmal" });
      again.addEventListener("click", function () { render(true); var f = els.view.querySelector(".hy-stage button"); if (f) f.focus(); });
      stage.appendChild(h("div", { class: "hy-footer-actions" }, [again, h("a", { class: "hy-btn", href: backHref, text: "Zurück" })]));
      updateStats();
      try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); }
    }
    show(false);
  }

  function optionButton(index, content, onPick) {
    var b = h("button", { type: "button", class: "hy-opt" }, [h("span", { class: "hy-opt__key", "aria-hidden": "true", text: String(index + 1) }), h("span", { class: "hy-opt__body" }, content)]);
    b.addEventListener("click", function () { onPick(b); });
    return b;
  }
  function revealCard(p) {
    return h("div", { class: "hy-reveal-card" }, [zhEl("p", p.zh, "hy-quiz__zh hy-quiz__zh--small"), pyEl("p", p.py), h("p", { class: "hy-quiz__de", text: p.de }), audioPair(p.zh)]);
  }

  /* Generic choice question. */
  function choice(stage, api, s, opts) {
    var options = shuffle([opts.answer].concat(opts.others));
    var list = h("div", { class: "hy-opts" + (opts.cls ? " " + opts.cls : "") });
    var answered = false, after = h("div", { class: "hy-after" });
    var buttons = options.map(function (o, i) {
      return optionButton(i, opts.content(o), function (b) {
        if (answered) return;
        answered = true;
        var ok = o === opts.answer;
        buttons.forEach(function (bb, j) {
          bb.disabled = true;
          if (options[j] === opts.answer) bb.classList.add("is-correct");
        });
        if (!ok) b.classList.add("is-wrong");
        opts.done(ok, after);
        api.nextButton(after);
      });
    });
    append(list, buttons);
    append(stage, [list, after]);
    s.onKey = function (e) {
      var n = parseInt(e.key, 10);
      if (!answered && n >= 1 && n <= buttons.length) { e.preventDefault(); buttons[n - 1].click(); }
    };
  }

  var RENDER = {
    karteikarten: function (p, stage, api, s) {
      var flipped = false;
      var graded = false;      /* the card's result is recorded (self-rated or typed check) – never count it twice */
      var typed = null;        /* typed-answer state, German -> Chinese only (see answerArea) */
      var cardEl = null, backEl = null, actionsEl = null, explain = null;
      function draw() {
        clear(stage);
        var dir = state.fcDir;
        var front = dir === "de"
          ? h("div", { class: "hy-flash__face" }, [h("p", { class: "hy-flash__hint", text: "Wie sagt man das auf Chinesisch?" }), h("p", { class: "hy-flash__de", text: p.de })])
          : h("div", { class: "hy-flash__face" }, [h("p", { class: "hy-flash__hint", text: "Was bedeutet das?" }), zhEl("p", p.zh, "hy-flash__zh"), pyEl("p", p.py), audioPair(p.zh)]);
        /* typed answer: on the front before flipping, and kept (read-only, with the verdict) once checked */
        if (dir === "de" && (!flipped || (typed && typed.checked))) front.appendChild(answerArea().box);
        var back = dir === "de"
          ? h("div", { class: "hy-flash__back" }, [zhEl("p", p.zh, "hy-flash__zh"), pyEl("p", p.py), audioPair(p.zh)])
          : h("div", { class: "hy-flash__back" }, [h("p", { class: "hy-flash__de", text: p.de }), p.lit ? h("p", { class: "hy-lit", text: "Wörtlich: " + p.lit }) : null]);
        /* "Erklären" once the answer side is visible (kept across redraws) */
        if (aiFeature() && p.id && BY_ID[p.id] === p) {
          if (!explain) explain = explainWidget(p);
          back.appendChild(explain.el);
        }
        back.hidden = !flipped;
        var card = h("div", { class: "hy-card hy-flash" + (flipped ? " is-flipped" : "") }, [front, back]);
        card.addEventListener("click", function (e) {
          if (e.target.closest && e.target.closest("button, .hy-answer")) return;
          if (!flipped) flip();
        });
        var actions = h("div", { class: "hy-flash__actions" });
        cardEl = card; backEl = back; actionsEl = actions;
        if (graded) {
          append(stage, [card, actions]);
          afterCheckActions(actions);   /* after insertion: it focuses "Weiter" */
          return actions;
        }
        if (!flipped) {
          var fb = h("button", { type: "button", class: "hy-btn hy-btn--primary", "data-autofocus": FINE_POINTER && dir === "de" ? null : "1" }, ["Umdrehen ", h("kbd", { text: "Leertaste" })]);
          fb.addEventListener("click", flip);
          actions.appendChild(fb);
        } else {
          var no = h("button", { type: "button", class: "hy-btn hy-btn--bad" }, [h("kbd", { text: "1" }), " Nicht gewusst"]);
          var yes = h("button", { type: "button", class: "hy-btn hy-btn--good", "data-autofocus": "1" }, [h("kbd", { text: "2" }), " Gewusst"]);
          no.addEventListener("click", function () { grade(false); });
          yes.addEventListener("click", function () { grade(true); });
          append(actions, [no, yes]);
        }
        append(stage, [card, actions]);
        return actions;
      }
      function flip() {
        flipped = true;
        var actions = draw();
        if (state.fcDir === "de") Speech.speak(p.zh, { btn: stage.querySelector(".hy-flash__back .hy-play") });
        var f = actions.querySelector("[data-autofocus]");
        if (f) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
      }
      function grade(ok) {
        if (graded) return;
        graded = true;
        review(p, ok, true);
        api.result(ok, p);
        api.next();
      }

      /* ---- typed answer (German -> Chinese) ---- */
      function answerArea() {
        if (typed) return typed;
        var id = "hy-answer-" + s.i;
        var input = h("input", {
          type: "text", id: id, class: "hy-input hy-answer__input", lang: "zh-CN", placeholder: "汉字 (hànzì) oder Pinyin",
          autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "done",
          "aria-describedby": id + "-hint", "data-autofocus": FINE_POINTER ? "1" : null
        });
        var btn = h("button", { type: "button", class: "hy-btn hy-answer__check", text: "Prüfen" });
        var status = h("div", { class: "hy-answer__status", role: "status", "aria-live": "polite" });
        var detail = h("div", { class: "hy-answer__detail" });
        var aiBox = h("div", { class: "hy-answer__ai", "aria-live": "polite" });
        var box = h("div", { class: "hy-answer" }, [
          h("label", { class: "hy-label hy-answer__label", for: id, text: "Ihre Antwort auf Chinesisch" }),
          h("div", { class: "hy-answer__row" }, [input, btn]),
          h("p", { class: "hy-answer__hint", id: id + "-hint", text: "Schriftzeichen oder Pinyin, Töne freiwillig (nǐ hǎo oder ni3 hao3). Eine chinesische Tastatur lässt sich in den Einstellungen Ihres Geräts hinzufügen." }),
          status, detail, aiBox
        ]);
        typed = { box: box, input: input, btn: btn, status: status, detail: detail, ai: aiBox, checked: false, composing: false, res: null, before: null };
        input.addEventListener("compositionstart", function () { typed.composing = true; });
        input.addEventListener("compositionend", function () { typed.composing = false; });
        input.addEventListener("keydown", function (e) {
          if (e.isComposing || e.keyCode === 229 || typed.composing) return;   /* Enter that confirms an IME candidate */
          if (e.key === "Enter") { e.preventDefault(); check(); }
          else if (FINE_POINTER && (e.key === " " || e.key === "Spacebar") && !input.value && !flipped) { e.preventDefault(); flip(); }
        });
        input.addEventListener("input", function () {
          if (!typed.checked && typed.status.firstChild) { clear(typed.status); typed.status.className = "hy-answer__status"; }
        });
        btn.addEventListener("click", check);
        return typed;
      }
      function check() {
        var t = typed;
        if (!t || t.checked || graded || flipped) return;
        var res = checkAnswer(t.input.value, p);
        if (res.empty) {
          t.status.className = "hy-answer__status is-hint";
          clear(t.status);
          t.status.appendChild(document.createTextNode("Bitte geben Sie zuerst eine Antwort ein – oder drehen Sie die Karte ohne Eingabe um."));
          try { t.input.focus(); } catch (e) { /* ignore */ }
          return;
        }
        t.checked = true; t.res = res;
        t.input.readOnly = true;
        t.input.setAttribute("aria-readonly", "true");
        t.btn.hidden = true;
        /* record now (correct -> "Gewusst", otherwise "Nicht gewusst"); keep what we need to undo it once */
        t.before = { box: state.box[p.id] ? { b: state.box[p.id].b, d: state.box[p.id].d } : null, seen: state.seen[p.id], learned: state.learned[p.id] };
        graded = true;
        review(p, res.ok, true);
        api.result(res.ok, p);
        t.recorded = res.ok;
        showVerdict(t, res);
        t.detail.appendChild(diffView(res));
        flipped = true;
        backEl.hidden = false;
        cardEl.classList.add("is-flipped");
        clear(actionsEl);
        afterCheckActions(actionsEl);
        Speech.speak(p.zh, { btn: backEl.querySelector(".hy-play") });
        if (!res.ok) aiSecondOpinion(t);
      }

      /* ---- AI grading: only for answers the local check did not accept ---- */
      function aiSecondOpinion(t) {
        if (!aiFeature() || !p.id || BY_ID[p.id] !== p || state.settings.ai === false) return;
        var answer = String(t.input.value || "").replace(/^\s+|\s+$/g, "");
        if (!answer || answer.length > 200) return;
        if (state.settings.ai !== true) { aiConsent(t.ai, function () { aiGrade(t, answer); }); return; }
        aiGrade(t, answer);
      }
      function aiGrade(t, answer) {
        var mine = s, idx = s.i;
        aiStatus(t.ai, "KI prüft Ihre Antwort …", "is-busy");
        aiCall("check", { id: p.id, answer: answer }).then(function (r) {
          if (session !== mine || mine.i !== idx || typed !== t) return;   /* card no longer on screen */
          var d = r.ok ? aiCheckData(r.data) : null;
          if (!d) { aiStatus(t.ai, r.ok ? AI_MSG.offline : aiErrorText(r), "is-quiet"); return; }
          clear(t.ai);
          var box = h("div", { class: "hy-ai hy-ai__verdict is-" + d.verdict }, [
            h("p", { class: "hy-ai__mark", text: AI_MSG.markCheck }),
            h("p", { class: "hy-ai__feedback", text: d.feedback })
          ]);
          if (d.verdict === "correct" || d.verdict === "acceptable") {
            var changed = knownAnyway(t, "ai");   /* no-op if the learner already overrode it */
            clear(t.status);
            t.status.className = "hy-answer__status is-ok";
            append(t.status, [h("strong", { text: d.verdict === "acceptable" ? "Richtig – andere Formulierung." : "Richtig." }),
              " ", h("span", { class: "hy-answer__counted", text: changed ? "Nach KI-Prüfung als „Gewusst“ gezählt." : "Als „Gewusst“ gezählt." })]);
            if (d.verdict === "acceptable" && d.better) {
              box.appendChild(h("p", { class: "hy-ai__label", text: "Ihr Satz:" }));
              box.appendChild(aiZhBlock(d.better, d.betterPy));
            }
          } else if (d.better && stripPunct(d.better) !== stripPunct(p.zh)) {
            box.appendChild(h("p", { class: "hy-ai__label", text: "Besser:" }));
            box.appendChild(aiZhBlock(d.better, d.betterPy));
          }
          t.ai.appendChild(box);
        });
      }
      function showVerdict(t, res) {
        var head = res.verdict === "correct" ? "Richtig!" : res.verdict === "close" ? "Fast richtig." : "Leider falsch.";
        clear(t.status);
        t.status.className = "hy-answer__status " + (res.ok ? "is-ok" : "is-bad");
        append(t.status, [h("strong", { text: head }), res.summary ? " " + res.summary : "",
          " ", h("span", { class: "hy-answer__counted", text: res.ok ? "Als „Gewusst“ gezählt." : "Als „Nicht gewusst“ gezählt." })]);
      }
      /* Turn the recorded "Nicht gewusst" into "Gewusst" – once (manual override or AI verdict). */
      function knownAnyway(t, how) {
        if (!t || !t.checked || t.recorded) return false;
        t.recorded = true;
        /* undo the "Nicht gewusst" record, then count it as "Gewusst" */
        if (t.before.box) state.box[p.id] = t.before.box; else delete state.box[p.id];
        if (t.before.seen) state.seen[p.id] = t.before.seen; else delete state.seen[p.id];
        if (t.before.learned) state.learned[p.id] = t.before.learned; else delete state.learned[p.id];
        review(p, true, true);
        var mi = s.mistakes.lastIndexOf(p);
        if (mi >= 0) s.mistakes.splice(mi, 1);
        s.score++;
        var counted = t.status.querySelector(".hy-answer__counted");
        if (counted && how !== "ai") counted.textContent = "Doch als „Gewusst“ gezählt.";
        var over = actionsEl && actionsEl.querySelector(".hy-answer__override");
        if (over) {
          var hadFocus = document.activeElement === over;
          over.parentNode.removeChild(over);
          var nx = actionsEl.querySelector(".hy-next");
          if (nx && (how !== "ai" || hadFocus)) { try { nx.focus({ preventScroll: true }); } catch (e) { nx.focus(); } }
        }
        return true;
      }
      function afterCheckActions(actions) {
        var t = typed;
        if (t && t.checked && !t.recorded) {
          var over = h("button", { type: "button", class: "hy-btn hy-btn--small hy-btn--ghost hy-answer__override", text: "Ich wusste es trotzdem" });
          over.addEventListener("click", function () { knownAnyway(t, "manual"); });
          actions.appendChild(over);
        }
        api.nextButton(actions);
      }
      function diffView(res) {
        var box = h("div", { class: "hy-diff" });
        if (res.mode === "hanzi" && res.verdict !== "correct") {
          var mine = h("p", { class: "hy-diff__line hy-diff__mine hy-zh", lang: "zh-Hans" });
          res.ops.forEach(function (o) {
            if (o.op === "eq") mine.appendChild(document.createTextNode(o.a));
            else if (o.op === "sub") mine.appendChild(h("span", { class: "hy-diff__ch is-wrong", title: "falsch", text: o.a }));
            else if (o.op === "extra") mine.appendChild(h("span", { class: "hy-diff__ch is-extra", title: "zu viel", text: o.a }));
            else mine.appendChild(h("span", { class: "hy-diff__ch is-missing", title: "fehlt", "aria-label": "fehlt", text: "＿" }));
          });
          /* correct sentence (original punctuation kept), characters the answer lacked or got wrong underlined */
          var fix = {};
          res.ops.forEach(function (o) { if (o.op === "sub" || o.op === "missing") fix[res.expected.from[o.bi]] = 1; });
          var right = h("div", { class: "hy-diff__line hy-diff__right hy-zh", lang: "zh-Hans" }), txt = res.expected.text, buf = "";
          for (var i = 0; i < txt.length; i++) {
            if (fix[i]) { if (buf) { right.appendChild(document.createTextNode(buf)); buf = ""; } right.appendChild(h("span", { class: "hy-diff__ch is-fix", text: txt.charAt(i) })); }
            else buf += txt.charAt(i);
          }
          if (buf) right.appendChild(document.createTextNode(buf));
          right.appendChild(pyEl("p", p.py, "hy-diff__py"));   /* pinyin directly under the marked characters */
          append(box, [
            h("div", { class: "hy-diff__row" }, [h("span", { class: "hy-diff__label", text: "Ihre Antwort" }), mine]),
            h("div", { class: "hy-diff__row" }, [h("span", { class: "hy-diff__label", text: "Richtig" }), right])
          ]);
          return box;
        }
        if (res.mode === "pinyin" && (res.toneErrors.length || res.ops)) {
          var line = h("p", { class: "hy-diff__line hy-diff__mine hy-diff__pyline" }), tones = null;
          if (res.toneErrors.length) {
            res.syllables.forEach(function (x, i) {
              if (i) line.appendChild(document.createTextNode(" "));
              line.appendChild(x.bad ? h("span", { class: "hy-diff__ch is-tone", title: "falscher Ton", text: x.text }) : document.createTextNode(x.text));
            });
            tones = h("p", { class: "hy-diff__note" }, ["Richtige Töne: "]);
            res.toneErrors.forEach(function (te, i) {
              append(tones, [i ? ", " : "", h("strong", { text: te.expected }), " statt " + te.got]);
            });
          } else {
            res.ops.forEach(function (o, i) {
              if (i) line.appendChild(document.createTextNode(" "));
              if (o.op === "eq") line.appendChild(document.createTextNode(o.text));
              else if (o.op === "sub") line.appendChild(h("span", { class: "hy-diff__ch is-wrong", title: "falsch", text: o.text }));
              else if (o.op === "extra") line.appendChild(h("span", { class: "hy-diff__ch is-extra", title: "zu viel", text: o.text }));
              else line.appendChild(h("span", { class: "hy-diff__ch is-missing", title: "fehlt", "aria-label": "fehlt", text: "＿" }));
            });
          }
          append(box, [
            h("div", { class: "hy-diff__row" }, [h("span", { class: "hy-diff__label", text: "Ihre Antwort" }), line, tones || null]),
            h("div", { class: "hy-diff__row" }, [h("span", { class: "hy-diff__label", text: "Richtig" }), pyEl("p", p.py, "hy-diff__py hy-py--keep"), zhEl("p", p.zh, "hy-diff__line")])
          ]);
          return box;
        }
        return box;   /* correct: the card's answer side says it all */
      }

      s.redraw = function () { draw(); };
      s.onKey = function (e) {
        if (graded) return;
        if (e.key === " " || e.key === "Spacebar") {
          if (!flipped) { e.preventDefault(); flip(); }
        } else if (flipped && (e.key === "1" || e.key === "ArrowLeft")) { e.preventDefault(); grade(false); }
        else if (flipped && (e.key === "2" || e.key === "ArrowRight")) { e.preventDefault(); grade(true); }
      };
      draw();
    },

    auswahl: function (p, stage, api, s) {
      var dir = Math.random() < 0.6 ? "de" : "zh";
      var key = dir === "de" ? "zh" : "de";
      var others = distractors(p, 3, key, true);
      if (dir === "de") {
        stage.appendChild(h("div", { class: "hy-quiz__prompt" }, [h("p", { class: "hy-flash__hint", text: "Wie sagt man das auf Chinesisch?" }), h("p", { class: "hy-quiz__de hy-quiz__de--big", text: p.de })]));
      } else {
        stage.appendChild(h("div", { class: "hy-quiz__prompt" }, [h("p", { class: "hy-flash__hint", text: "Was bedeutet das?" }), zhEl("p", p.zh, "hy-quiz__zh"), pyEl("p", p.py), audioPair(p.zh)]));
      }
      choice(stage, api, s, {
        answer: p, others: others, cls: dir === "de" ? "hy-opts--zh" : "",
        content: function (o) {
          return dir === "de" ? [zhEl("span", o.zh, "hy-opt__zh"), pyEl("span", o.py, "hy-opt__py")] : [h("span", { text: o.de })];
        },
        done: function (ok, after) {
          review(p, ok, false); api.result(ok, p);
          api.feedback(ok, ok ? "" : "Richtig ist: " + (dir === "de" ? p.zh + " (" + p.py + ")" : p.de));
          after.appendChild(revealCard(p));
          Speech.speak(p.zh, { btn: after.querySelector(".hy-play") });
        }
      });
    },

    hoeren: function (p, stage, api, s) {
      var big = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-listen", "data-autofocus": "1" }, [icon("play"), h("span", { class: "hy-btn__text", text: "Anhören" })]);
      big.addEventListener("click", function () { Speech.speak(p.zh, { btn: big }); });
      var slow = playBtn(p.zh, { slow: true, text: "Langsam" });
      stage.appendChild(h("div", { class: "hy-quiz__prompt" }, [
        h("p", { class: "hy-flash__hint", text: "Hören Sie zu: Was bedeutet der Satz?" }),
        h("div", { class: "hy-listen__row" }, [big, slow])
      ]));
      choice(stage, api, s, {
        answer: p, others: distractors(p, 3, "de", true),
        content: function (o) { return [h("span", { text: o.de })]; },
        done: function (ok, after) {
          review(p, ok, false); api.result(ok, p);
          api.feedback(ok, ok ? "" : "Richtig ist: " + p.de);
          after.appendChild(revealCard(p));
        }
      });
      Speech.speak(p.zh, { btn: big });
    },

    satzbau: function (p, stage, api, s) {
      var words = p.words, n = words.length;
      var order = [];
      for (var i = 0; i < n; i++) order.push(i);
      var correctKey = words.map(function (w) { return w.zh; }).join("|");
      var shuffled = order;
      for (var tries = 0; tries < 12; tries++) {
        shuffled = shuffle(order);
        if (shuffled.map(function (k) { return words[k].zh; }).join("|") !== correctKey) break;
      }
      var placed = [], done = false;
      stage.appendChild(h("div", { class: "hy-quiz__prompt" }, [
        h("p", { class: "hy-flash__hint", text: "Bauen Sie den Satz auf Chinesisch:" }),
        h("p", { class: "hy-quiz__de hy-quiz__de--big", text: p.de })
      ]));
      var answerRow = h("div", { class: "hy-build hy-build--answer", role: "group", "aria-label": "Ihre Antwort" });
      var poolRow = h("div", { class: "hy-build hy-build--pool", role: "group", "aria-label": "Verfügbare Wörter" });
      var check = h("button", { type: "button", class: "hy-btn hy-btn--primary", text: "Prüfen" });
      var resetB = h("button", { type: "button", class: "hy-btn", text: "Zurücksetzen" });
      var after = h("div", { class: "hy-after" });
      function tile(k, where, pos) {
        var w = words[k];
        var b = h("button", { type: "button", class: "hy-tile hy-tile--build", "aria-label": w.zh + " " + w.py + (where === "pool" ? " – einfügen" : " – entfernen") }, [
          zhEl("span", w.zh, "hy-tile__zh"), pyEl("span", w.py, "hy-tile__py")
        ]);
        b.disabled = done;
        b.addEventListener("click", function () {
          if (done) return;
          var at;
          if (where === "pool") { at = Array.prototype.indexOf.call(poolRow.children, b); placed.push(k); }
          else { at = pos; placed.splice(pos, 1); }
          draw(where, at);
        });
        return b;
      }
      function draw(from, pos) {
        clear(answerRow); clear(poolRow);
        if (!placed.length) answerRow.appendChild(h("span", { class: "hy-build__empty", text: "Tippen Sie die Wörter in der richtigen Reihenfolge an." }));
        placed.forEach(function (k, j) { answerRow.appendChild(tile(k, "answer", j)); });
        shuffled.forEach(function (k) {
          if (placed.indexOf(k) < 0) poolRow.appendChild(tile(k, "pool"));
        });
        check.disabled = done || placed.length !== n;
        resetB.disabled = done || !placed.length;
        if (from) {
          var row = from === "pool" ? poolRow : answerRow;
          var btns = row.querySelectorAll("button");
          var target = btns.length ? btns[Math.min(pos || 0, btns.length - 1)]
            : (from === "pool" ? check : poolRow.querySelector("button"));
          if (target && !target.disabled) target.focus();
        }
      }
      check.addEventListener("click", function () {
        if (done || placed.length !== n) return;
        done = true;
        var ok = placed.map(function (k) { return words[k].zh; }).join("|") === correctKey;
        review(p, ok, false); api.result(ok, p);
        draw();
        answerRow.classList.add(ok ? "is-ok" : "is-bad");
        api.feedback(ok, ok ? "" : "So ist es richtig:");
        after.appendChild(revealCard(p));
        Speech.speak(p.zh, { btn: after.querySelector(".hy-play") });
        api.nextButton(after);
      });
      resetB.addEventListener("click", function () { placed = []; draw(); var f = poolRow.querySelector("button"); if (f) f.focus(); });
      append(stage, [answerRow, poolRow, h("div", { class: "hy-flash__actions" }, [resetB, check]), after]);
      draw();
    },

    toene: function (item, stage, api, s) {
      var base = stripTones(item.py);
      var variants = toneVariants(base);
      var correct = placeTone(base, toneOf(item.py));
      var big = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-listen", "data-autofocus": "1" }, [icon("play"), h("span", { class: "hy-btn__text", text: "Anhören" })]);
      big.addEventListener("click", function () { Speech.speak(item.zh, { btn: big, careful: true }); });
      stage.appendChild(h("div", { class: "hy-quiz__prompt" }, [
        h("p", { class: "hy-flash__hint", text: "Welchen Ton hören Sie?" }),
        h("div", { class: "hy-listen__row" }, [big, playBtn(item.zh, { slow: true, text: "Langsam", careful: true })])
      ]));
      var list = h("div", { class: "hy-opts hy-opts--tones" });
      var after = h("div", { class: "hy-after" });
      var answered = false;
      var buttons = variants.map(function (v, i) {
        return optionButton(i, [h("span", { class: "hy-py hy-py--keep hy-opt__tone" }, h("span", { class: "hy-t" + (i + 1), text: v })), h("span", { class: "hy-opt__sub", text: (i + 1) + ". Ton" })], function (b) {
          if (answered) return;
          answered = true;
          var ok = v === correct;
          buttons.forEach(function (bb, j) { bb.disabled = true; if (variants[j] === correct) bb.classList.add("is-correct"); });
          if (!ok) b.classList.add("is-wrong");
          api.result(ok, { zh: item.zh, py: item.py, de: item.de });
          api.feedback(ok, ok ? "" : "Es war der " + toneOf(item.py) + ". Ton: " + item.py);
          after.appendChild(h("div", { class: "hy-reveal-card" }, [zhEl("p", item.zh, "hy-quiz__zh hy-quiz__zh--small"), pyEl("p", item.py, "hy-py--keep"), h("p", { class: "hy-quiz__de", text: item.de }), audioPair(item.zh, true)]));
          api.nextButton(after);
        });
      });
      append(list, buttons);
      append(stage, [list, after]);
      s.onKey = function (e) {
        var n = parseInt(e.key, 10);
        if (!answered && n >= 1 && n <= 4) { e.preventDefault(); buttons[n - 1].click(); }
      };
      Speech.speak(item.zh, { btn: big, careful: true });
    }
  };

  /* ---------- global keys ---------- */
  document.addEventListener("keydown", function (e) {
    if (!session || !session.onKey || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
    if ((e.key === " " || e.key === "Enter") && tag === "BUTTON") return; /* let the focused button act */
    if (!ROOT.contains(document.activeElement) && document.activeElement !== document.body) return;
    session.onKey(e);
  });

  /* ---------- boot ---------- */
  buildShell();
  render(true);
  global.addEventListener("hashchange", function () { render(false); });
  if (!Speech.available) Speech.checkNotice(true);
})(typeof window !== "undefined" ? window : this);
