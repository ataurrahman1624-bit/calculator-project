/* app.js - glue between the Jison-generated parser (Lex + Yacc) and the UI */
(function () {
  "use strict";

  /* ---------- semantic helpers called from grammar actions (yy.calc) ---------- */
  var angleMode = "RAD"; // or "DEG"

  var calc = {
    divide: function (a, b) {
      if (b === 0) throw new Error("Division by zero");
      return a / b;
    },
    factorial: function (n) {
      if (n < 0 || Math.floor(n) !== n) throw new Error("Factorial needs a non-negative integer");
      if (n > 170) return Infinity;
      var r = 1;
      for (var i = 2; i <= n; i++) r *= i;
      return r;
    },
    func: function (name, x) {
      name = name.toLowerCase();
      var toRad = angleMode === "DEG" ? Math.PI / 180 : 1;
      var fromRad = angleMode === "DEG" ? 180 / Math.PI : 1;
      switch (name) {
        case "sin": return Math.sin(x * toRad);
        case "cos": return Math.cos(x * toRad);
        case "tan": return Math.tan(x * toRad);
        case "asin": return Math.asin(x) * fromRad;
        case "acos": return Math.acos(x) * fromRad;
        case "atan": return Math.atan(x) * fromRad;
        case "sqrt":
          if (x < 0) throw new Error("Square root of a negative number");
          return Math.sqrt(x);
        case "cbrt": return Math.cbrt(x);
        case "log":
          if (x <= 0) throw new Error("Logarithm needs a positive number");
          return Math.log10(x);
        case "ln":
          if (x <= 0) throw new Error("Logarithm needs a positive number");
          return Math.log(x);
        case "exp": return Math.exp(x);
        case "abs": return Math.abs(x);
        case "floor": return Math.floor(x);
        case "ceil": return Math.ceil(x);
        case "round": return Math.round(x);
      }
      throw new Error("Unknown function: " + name);
    }
  };

  /* Wire the shared state into the generated parser. */
  var parser = window.parser; // `jison -m js` declares a global `parser`
  parser.yy = parser.yy || {};
  parser.yy.calc = calc;
  parser.yy.parseError = function (msg, hash) {
    var err = new Error(msg);
    err.hash = hash;
    throw err;
  };

  function evaluate(src) {
    var value = parser.parse(src);
    if (typeof value !== "number" || isNaN(value)) throw new Error("Invalid result");
    return value;
  }

  function format(n) {
    if (!isFinite(n)) return n > 0 ? "∞" : n < 0 ? "-∞" : "NaN";
    // Trim floating-point noise (0.1+0.2 -> 0.3)
    var s = Number(n.toPrecision(12));
    var str = String(s);
    if (Math.abs(s) >= 1e15 || (Math.abs(s) < 1e-9 && s !== 0)) {
      str = s.toExponential(8).replace(/\.?0+e/, "e");
    }
    return str;
  }

  /* Turn parser errors into friendly text. */
  function friendly(e) {
    var m = String(e.message || e);
    if (/Division by zero|Factorial|Square root|Logarithm/.test(m)) return m;
    if (/Unrecognized text|INVALID/.test(m)) return "Unexpected character";
    if (/Parse error|Expecting/.test(m)) return "Syntax error";
    return m.split("\n")[0];
  }

  /* ---------- persistence helpers ---------- */
  var STORAGE_KEY = "lex_yacc_calc_state_v1";

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        hist: hist,
        angleMode: angleMode,
        lastAnswer: lastAnswer,
        theme: currentTheme
      }));
    } catch (e) {
      // Ignore storage errors (private mode / quota)
    }
  }

  /* ---------- UI elements ---------- */
  var $expr = document.getElementById("expr");
  var $result = document.getElementById("result");
  var $statusBadge = document.getElementById("statusBadge");
  var $ansHint = document.getElementById("ansHint");
  var $copyBtn = document.getElementById("copyBtn");
  var $history = document.getElementById("history");
  var $histCount = document.getElementById("histCount");
  var $tokens = document.getElementById("tokens");
  var $tokenCount = document.getElementById("tokenCount");
  var $prepNote = document.getElementById("prepNote");
  var $mode = document.getElementById("mode");
  var $themeToggle = document.getElementById("themeToggle");
  var $sci = document.getElementById("sci");
  var $sciToggle = document.getElementById("sciToggle");
  var $clearHist = document.getElementById("clearHist");

  var saved = loadState();
  var lastAnswer = saved && typeof saved.lastAnswer === "number" && isFinite(saved.lastAnswer) ? saved.lastAnswer : 0;
  var hist = saved && Array.isArray(saved.hist) ? saved.hist.slice(0, 30) : [];
  var currentTheme = saved && saved.theme === "light" ? "light" : "dark";
  if (saved && (saved.angleMode === "RAD" || saved.angleMode === "DEG")) {
    angleMode = saved.angleMode;
  }

  var histIndex = -1;
  var draftExpr = "";
  var copyTimer = null;

  function applyTheme(theme) {
    currentTheme = theme;
    if (theme === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      $themeToggle.textContent = "☾";
      $themeToggle.title = "Switch to dark theme";
    } else {
      document.documentElement.removeAttribute("data-theme");
      $themeToggle.textContent = "☀";
      $themeToggle.title = "Switch to light theme";
    }
  }

  function updateModeUi() {
    $mode.textContent = angleMode;
    $mode.setAttribute("aria-pressed", angleMode === "DEG" ? "true" : "false");
  }

  function updateAnsHint() {
    $ansHint.textContent = "Ans = " + format(lastAnswer);
  }

  function setStatus(label, kind) {
    $statusBadge.textContent = label;
    $statusBadge.className = "status-badge" + (kind ? " " + kind : "");
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function insert(text) {
    var el = $expr;
    var s = el.selectionStart != null ? el.selectionStart : el.value.length;
    var e = el.selectionEnd != null ? el.selectionEnd : el.value.length;
    el.value = el.value.slice(0, s) + text + el.value.slice(e);
    var pos = s + text.length;
    el.setSelectionRange(pos, pos);
    el.focus();
    histIndex = -1;
    live();
  }

  function backspace() {
    var el = $expr;
    var s = el.selectionStart != null ? el.selectionStart : el.value.length;
    var e = el.selectionEnd != null ? el.selectionEnd : el.value.length;
    if (s !== e) {
      el.value = el.value.slice(0, s) + el.value.slice(e);
      el.setSelectionRange(s, s);
    } else if (s > 0) {
      el.value = el.value.slice(0, s - 1) + el.value.slice(s);
      el.setSelectionRange(s - 1, s - 1);
    }
    el.focus();
    histIndex = -1;
    live();
  }

  function clearAll() {
    $expr.value = "";
    $result.textContent = "0";
    $result.classList.remove("error", "pending");
    setStatus("Ready", "");
    histIndex = -1;
    draftExpr = "";
    renderTokens("");
    $expr.focus();
  }

  function ansLiteral(n) {
    if (!isFinite(n)) return "0";
    var s = String(Number(n.toPrecision(12)));
    var m = s.match(/^(-?\d+(?:\.\d+)?)e([+-]?\d+)$/i);
    if (!m) return s;
    var exp = parseInt(m[2], 10);
    return m[1] + "*10^" + (exp < 0 ? "(" + exp + ")" : exp);
  }

  /* Allow "Ans" and unicode operators. */
  function prepare(src) {
    var safeAns = ansLiteral(lastAnswer);
    return src
      .replace(/×/g, "*")
      .replace(/÷/g, "/")
      .replace(/−/g, "-")
      .replace(/π/g, "pi")
      .replace(/√/g, "sqrt")
      .replace(/\bans\b/gi, "(" + safeAns + ")");
  }

  function tokenCategory(name) {
    if (name === "NUMBER") return "NUMBER";
    if (name === "FUNC") return "FUNC";
    if (name === "PI" || name === "E") return "CONST";
    if (name === "(" || name === ")") return "PAREN";
    if (name === "INVALID") return "bad";
    return "OP";
  }

  /* Show the Lex stage output: the token stream for the preprocessed expression. */
  function renderTokens(rawSrc) {
    $tokens.innerHTML = "";
    var trimmed = rawSrc.trim();
    if (!trimmed) {
      $tokens.innerHTML = '<span class="tok-empty">Tokens appear here as you type</span>';
      $tokenCount.textContent = "0 tokens";
      $prepNote.hidden = true;
      $prepNote.textContent = "";
      return { hasInvalid: false, count: 0 };
    }

    var prepared = prepare(rawSrc);
    if (prepared !== rawSrc) {
      $prepNote.hidden = false;
      $prepNote.textContent = "Lex input: " + prepared;
    } else {
      $prepNote.hidden = true;
      $prepNote.textContent = "";
    }

    var lexer = parser.lexer;
    var count = 0;
    var hasInvalid = false;

    try {
      lexer.setInput(prepared, parser.yy);
      var t, guard = 0;
      while (guard++ < 200) {
        t = lexer.lex();
        // Jison returns numeric ids for some builds; map through terminals_ if so
        var name = typeof t === "number" ? (parser.terminals_ && parser.terminals_[t]) || String(t) : t;
        if (name === "EOF" || name === 1 || name === "$end") break;

        count++;
        if (name === "INVALID") hasInvalid = true;

        var chip = document.createElement("span");
        var cat = tokenCategory(String(name));
        chip.className = "tok tok-" + cat;
        chip.title = "Token: " + name + ' | Lexeme: "' + lexer.yytext + '"';
        chip.innerHTML = "<b>" + escapeHtml(String(name)) + "</b><i>" + escapeHtml(lexer.yytext) + "</i>";
        $tokens.appendChild(chip);
      }
      $tokenCount.textContent = count + (count === 1 ? " token" : " tokens");
    } catch (err) {
      $tokens.innerHTML = '<span class="tok-empty">Lexer error</span>';
      $tokenCount.textContent = "0 tokens";
      hasInvalid = true;
    }

    return { hasInvalid: hasInvalid, count: count };
  }

  /* Live preview while typing. */
  function live() {
    var src = $expr.value;
    var lexInfo = renderTokens(src);
    if (!src.trim()) {
      $result.textContent = "0";
      $result.classList.remove("error", "pending");
      setStatus("Ready", "");
      return;
    }
    try {
      var val = evaluate(prepare(src));
      $result.textContent = format(val);
      $result.classList.remove("error", "pending");
      setStatus("Live", "live");
    } catch (e) {
      $result.classList.remove("error");
      $result.classList.add("pending");
      $result.textContent = "…";
      setStatus(lexInfo.hasInvalid ? "Invalid token" : "Typing…", lexInfo.hasInvalid ? "warn" : "");
    }
  }

  function equals() {
    var src = $expr.value.trim();
    if (!src) return;
    try {
      var v = evaluate(prepare(src));
      var out = format(v);
      if (isFinite(v)) {
        lastAnswer = v;
        updateAnsHint();
      }
      $result.textContent = out;
      $result.classList.remove("error", "pending");
      setStatus("Solved", "live");

      if (!hist.length || hist[0].expr !== src || hist[0].out !== out) {
        hist.unshift({ expr: src, out: out });
        if (hist.length > 30) hist.pop();
      }
      histIndex = -1;
      saveState();
      renderHistory();
    } catch (e) {
      $result.textContent = friendly(e);
      $result.classList.remove("pending");
      $result.classList.add("error");
      setStatus("Error", "err");
    }
  }

  function renderHistory() {
    $history.innerHTML = "";
    $histCount.textContent = hist.length + (hist.length === 1 ? " entry" : " entries");

    if (!hist.length) {
      $history.innerHTML = '<li class="empty">No calculations yet.<br>Press = or Enter to save one.</li>';
      return;
    }

    hist.forEach(function (h, idx) {
      var li = document.createElement("li");

      var body = document.createElement("div");
      body.className = "hist-item-body";
      body.innerHTML = '<span class="hist-expr">' + escapeHtml(h.expr) + '</span><strong class="hist-out">= ' + escapeHtml(h.out) + "</strong>";

      var del = document.createElement("button");
      del.type = "button";
      del.className = "hist-del";
      del.setAttribute("aria-label", "Remove entry");
      del.title = "Remove from history";
      del.textContent = "×";
      del.addEventListener("click", function (ev) {
        ev.stopPropagation();
        hist.splice(idx, 1);
        saveState();
        renderHistory();
      });

      li.appendChild(body);
      li.appendChild(del);
      li.addEventListener("click", function () {
        $expr.value = h.expr;
        histIndex = idx;
        live();
        $expr.focus();
      });
      $history.appendChild(li);
    });
  }

  function copyResult() {
    var text = $result.textContent;
    if (!text || text === "…" || $result.classList.contains("error")) return;

    function showCopied() {
      $copyBtn.textContent = "Copied!";
      $copyBtn.classList.add("copied");
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () {
        $copyBtn.textContent = "Copy";
        $copyBtn.classList.remove("copied");
      }, 1400);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(showCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }

    function fallbackCopy() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showCopied();
      } catch (err) {
        // Ignore copy failure
      }
      document.body.removeChild(ta);
    }
  }

  /* ---------- Event wiring ---------- */
  document.querySelector(".calc").addEventListener("click", function (ev) {
    var btn = ev.target.closest(".keys button");
    if (!btn) return;
    var act = btn.getAttribute("data-act");
    var val = btn.getAttribute("data-v");
    if (act === "eq") equals();
    else if (act === "clear") clearAll();
    else if (act === "back") backspace();
    else if (act === "ans") insert("Ans");
    else if (val) insert(val);
  });

  $expr.addEventListener("input", function () {
    histIndex = -1;
    live();
  });

  $expr.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      equals();
    } else if (e.key === "Escape") {
      e.preventDefault();
      clearAll();
    } else if (e.key === "ArrowUp" && hist.length) {
      e.preventDefault();
      if (histIndex === -1) draftExpr = $expr.value;
      if (histIndex < hist.length - 1) {
        histIndex++;
        $expr.value = hist[histIndex].expr;
        live();
      }
    } else if (e.key === "ArrowDown" && histIndex >= 0) {
      e.preventDefault();
      histIndex--;
      $expr.value = histIndex === -1 ? draftExpr : hist[histIndex].expr;
      live();
    }
  });

  $mode.addEventListener("click", function () {
    angleMode = angleMode === "RAD" ? "DEG" : "RAD";
    updateModeUi();
    saveState();
    live();
  });

  $themeToggle.addEventListener("click", function () {
    applyTheme(currentTheme === "dark" ? "light" : "dark");
    saveState();
  });

  $copyBtn.addEventListener("click", copyResult);

  $sciToggle.addEventListener("click", function () {
    var open = $sci.classList.toggle("open");
    $sciToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });

  $clearHist.addEventListener("click", function () {
    hist = [];
    histIndex = -1;
    saveState();
    renderHistory();
  });

  /* Side panel tabs */
  document.querySelectorAll(".side-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      var targetId = tab.getAttribute("data-tab");
      document.querySelectorAll(".side-tab").forEach(function (t) {
        var active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".tab-pane").forEach(function (pane) {
        var active = pane.id === targetId;
        pane.classList.toggle("active", active);
        pane.hidden = !active;
      });
    });
  });

  /* Clickable example expressions in Lex & Yacc tab */
  document.querySelectorAll(".ex-chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      var ex = chip.getAttribute("data-ex");
      if (!ex) return;
      $expr.value = ex;
      histIndex = -1;
      live();
      $expr.focus();
    });
  });

  /* Initial render */
  applyTheme(currentTheme);
  updateModeUi();
  updateAnsHint();
  renderHistory();
  clearAll();

  /* Expose for the console / tests. */
  window.CalcEngine = {
    evaluate: function (s) { return evaluate(prepare(s)); },
    setMode: function (m) {
      angleMode = m;
      updateModeUi();
    }
  };
})();
