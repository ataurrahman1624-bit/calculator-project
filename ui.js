/* ============================================================================
 * ui.js
 * DOM orchestration for Lexicalc: Calculator, Graph, Solver, Convert,
 * Steps/History/Variables side panel, keyboard shortcuts, and Settings.
 * ============================================================================ */
(function (root) {
  "use strict";

  var GRAPH_COLORS = ["#ff7a1a", "#38bdf8", "#34d399", "#a78bfa", "#f472b6", "#facc15"];
  var HINT_EXAMPLES = [
    "Try 15% of 80",
    "Try 2 + 3 * 4 ^ 2",
    "Try 200 + 10%",
    "Try sin(pi / 6) + 5!",
    "Try nCr(10, 3)",
    "Try a = 5"
  ];

  function createApp(deps) {
    var engine = deps.engine;
    var storage = deps.storage;
    var graphMod = deps.graph;

    var state = storage.loadState();
    // Re-parse persisted user functions into live ASTs via Jison
    Object.keys(state.funcs).forEach(function (name) {
      var fn = state.funcs[name];
      try {
        fn.ast = engine.parse(fn.source, { equationMode: false });
      } catch (e) {
        delete state.funcs[name];
      }
    });

    /* ---------- DOM references ---------- */
    var $ = function (id) { return document.getElementById(id); };
    var $exprInput = $("exprInput");
    var $calcResult = $("calcResult");
    var $calcError = $("calcError");
    var $angleBadge = $("angleBadge");
    var $angleKeyBtn = $("angleKeyBtn");
    var $graphAngleBtn = $("graphAngleBtn");
    var $memoryBadge = $("memoryBadge");
    var $ansBadge = $("ansBadge");
    var $secondBtn = $("secondBtn");
    var $mobileSciToggle = $("mobileSciToggle");
    var $sciKeypad = $("sciKeypad");
    var $stepsContainer = $("stepsContainer");
    var $lexTokens = $("lexTokens");
    var $lexCount = $("lexCount");
    var $historyList = $("historyList");
    var $historyCount = $("historyCount");
    var $varsList = $("varsList");
    var $varAddForm = $("varAddForm");
    var $varNameInput = $("varNameInput");
    var $varExprInput = $("varExprInput");
    var $varFormError = $("varFormError");
    var $sidePanel = $("sidePanel");
    var $sideDrawerToggle = $("sideDrawerToggle");
    var $toast = $("toast");

    var $graphFunctionsList = $("graphFunctionsList");
    var $graphCanvas = $("graphCanvas");
    var $graphTooltip = $("graphTooltip");

    var $solverForm = $("solverForm");
    var $solverInput = $("solverInput");
    var $solverError = $("solverError");
    var $solverResult = $("solverResult");

    var $convertCategories = $("convertCategories");
    var $currencyStatusBar = $("currencyStatusBar");
    var $currencyMeta = $("currencyMeta");
    var $refreshRatesBtn = $("refreshRatesBtn");
    var $convFromVal = $("convFromVal");
    var $convFromUnit = $("convFromUnit");
    var $convToVal = $("convToVal");
    var $convToUnit = $("convToUnit");
    var $convSwapBtn = $("convSwapBtn");
    var $allUnitsGrid = $("allUnitsGrid");

    var $shortcutsDialog = $("shortcutsDialog");
    var $settingsDialog = $("settingsDialog");
    var $aboutDialog = $("aboutDialog");
    var $settingTheme = $("settingTheme");
    var $settingAngle = $("settingAngle");
    var $settingPrecision = $("settingPrecision");
    var $precisionVal = $("precisionVal");
    var $settingGrouping = $("settingGrouping");
    var $settingHaptics = $("settingHaptics");

    /* ---------- Runtime state ---------- */
    var activeMainTab = "calcPanel";
    var secondMode = false;
    var currentResultText = "0";
    var currentResultValue = 0;
    var undoStack = [""];
    var undoIndex = 0;
    var histBrowseIdx = -1;
    var histDraft = "";
    var toastTimer = null;
    var hintIdx = 0;
    var audioCtx = null;

    var activeConvCategory = "length";
    var currencyCache = storage.loadCurrencyCache();
    var currencyFetching = false;

    /* ---------- Helpers ---------- */
    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function showToast(msg) {
      $toast.textContent = msg;
      $toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        $toast.hidden = true;
      }, 2000);
    }

    function playFeedback() {
      if (!state.settings.haptics) return;
      try {
        if (navigator.vibrate) navigator.vibrate(6);
      } catch (e) {}
      try {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!audioCtx) audioCtx = new Ctx();
        if (audioCtx.state === "suspended") audioCtx.resume();
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(520, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.015, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.03);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.032);
      } catch (e) {}
    }

    function getEvalContext() {
      return {
        angleMode: state.settings.angleMode,
        precision: state.settings.precision,
        grouping: state.settings.grouping,
        vars: state.vars,
        funcs: state.funcs,
        ans: state.ans
      };
    }

    function formatOut(n) {
      return engine.formatNumber(n, {
        precision: state.settings.precision,
        grouping: state.settings.grouping
      });
    }

    function copyText(text, label) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          showToast(label || "Copied");
        }, function () {
          fallbackCopy(text, label);
        });
      } else {
        fallbackCopy(text, label);
      }
    }

    function fallbackCopy(text, label) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showToast(label || "Copied");
      } catch (e) {
        showToast("Copy unavailable");
      }
      document.body.removeChild(ta);
    }

    /* ---------- Theme & Angle Mode ---------- */
    var mediaDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

    function applyTheme() {
      var pref = state.settings.theme;
      var effective = pref === "system"
        ? (mediaDark && !mediaDark.matches ? "light" : "dark")
        : pref;
      if (effective === "light") {
        document.documentElement.setAttribute("data-theme", "light");
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
      if (graphCtrl) graphCtrl.redraw();
    }

    if (mediaDark && mediaDark.addEventListener) {
      mediaDark.addEventListener("change", function () {
        if (state.settings.theme === "system") applyTheme();
      });
    }

    function syncStatusUi() {
      var mode = state.settings.angleMode;
      $angleBadge.textContent = mode;
      $angleBadge.setAttribute("aria-label", "Angle mode: " + (mode === "DEG" ? "Degrees" : "Radians"));
      $angleKeyBtn.textContent = mode;
      $graphAngleBtn.textContent = mode;

      if (state.memory !== 0) {
        $memoryBadge.hidden = false;
        $memoryBadge.title = "Memory: " + formatOut(state.memory);
      } else {
        $memoryBadge.hidden = true;
      }

      $ansBadge.textContent = "Ans = " + formatOut(state.ans);
      $settingTheme.value = state.settings.theme;
      $settingAngle.value = mode;
      $settingPrecision.value = state.settings.precision;
      $precisionVal.textContent = state.settings.precision;
      $settingGrouping.checked = state.settings.grouping;
      $settingHaptics.checked = state.settings.haptics;
    }

    function toggleAngleMode() {
      state.settings.angleMode = state.settings.angleMode === "RAD" ? "DEG" : "RAD";
      storage.saveState(state);
      syncStatusUi();
      evaluateLive(false);
      if (graphCtrl) graphCtrl.redraw();
      showToast("Angle mode: " + state.settings.angleMode);
    }

    /* ---------- Undo / Redo for expression ---------- */
    function pushUndo(val) {
      if (undoStack[undoIndex] === val) return;
      undoStack = undoStack.slice(0, undoIndex + 1);
      undoStack.push(val);
      if (undoStack.length > 80) undoStack.shift();
      undoIndex = undoStack.length - 1;
    }

    function undoExpr() {
      if (undoIndex <= 0) return;
      undoIndex--;
      $exprInput.value = undoStack[undoIndex];
      evaluateLive(false);
    }

    function redoExpr() {
      if (undoIndex >= undoStack.length - 1) return;
      undoIndex++;
      $exprInput.value = undoStack[undoIndex];
      evaluateLive(false);
    }

    /* ---------- Main & Side Tabs ---------- */
    function switchMainTab(panelId) {
      activeMainTab = panelId;
      document.querySelectorAll(".seg-tab").forEach(function (btn) {
        var active = btn.getAttribute("data-main-tab") === panelId;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".main-panel").forEach(function (panel) {
        var active = panel.id === panelId;
        panel.classList.toggle("active", active);
        panel.hidden = !active;
      });
      if (panelId === "graphPanel" && graphCtrl) {
        setTimeout(function () { graphCtrl.redraw(); }, 20);
      }
      if (panelId === "convertPanel" && activeConvCategory === "currency") {
        maybeFetchCurrencyRates(false);
      }
    }

    function switchSideTab(paneId) {
      document.querySelectorAll(".side-tab").forEach(function (btn) {
        var active = btn.getAttribute("data-side-tab") === paneId;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".side-pane").forEach(function (pane) {
        var active = pane.id === paneId;
        pane.classList.toggle("active", active);
        pane.hidden = !active;
      });
      if ($sidePanel.classList.contains("collapsed")) {
        $sidePanel.classList.remove("collapsed");
        $sideDrawerToggle.setAttribute("aria-expanded", "true");
      }
    }

    /* ---------- Steps & Lex Tokens Rendering ---------- */
    function renderEmptySteps() {
      $stepsContainer.innerHTML =
        '<div class="empty-state">' +
          '<p><strong>No steps yet</strong></p>' +
          '<p>Type an expression like <code>2 + 3 * 4</code> or <code>15% of 80</code> to see the step-by-step evaluation.</p>' +
        '</div>';
      $lexTokens.innerHTML = "";
      $lexCount.textContent = "0";
    }

    function renderTokens(src) {
      if (!src.trim()) {
        $lexTokens.innerHTML = "";
        $lexCount.textContent = "0";
        return;
      }
      try {
        var toks = engine.tokenize(src, { equationMode: false });
        $lexCount.textContent = String(toks.length);
        $lexTokens.innerHTML = toks.map(function (t) {
          return '<span class="tok-pill">' + escapeHtml(t.text) + '<small>' + escapeHtml(t.type) + '</small></span>';
        }).join("");
      } catch (e) {
        $lexCount.textContent = "0";
      }
    }

    function renderSteps(res) {
      var html = "";
      html += '<div class="step-card start-card">' +
        '<span class="step-tag">START</span>' +
        '<div class="step-expr">' + escapeHtml(res.startText) + '</div>' +
      '</div>';

      res.steps.forEach(function (st) {
        var exprHtml = st.exprParts.map(function (p) {
          return p.highlight
            ? '<span class="step-chip">' + escapeHtml(p.text) + '</span>'
            : escapeHtml(p.text);
        }).join("");

        html += '<div class="step-card">' +
          '<span class="step-tag">Step ' + st.index + '</span>' +
          '<div class="step-expr">' + exprHtml + '</div>' +
          '<div class="step-op">' + escapeHtml(st.operation) + '</div>' +
          '<div class="step-reason">' + escapeHtml(st.reason) + '</div>' +
        '</div>';
      });

      html += '<div class="step-card answer-card">' +
        '<span class="step-tag">ANSWER</span>' +
        '<div class="answer-value">' + escapeHtml(res.formatted) + '</div>' +
      '</div>';

      $stepsContainer.innerHTML = html;
    }

    function showCalcError(errInfo, src) {
      var msgHtml = "<strong>" + escapeHtml(errInfo.message) + "</strong>";
      if (errInfo.pos && src && src.length > 0) {
        var start = Math.max(0, Math.min(src.length, errInfo.pos.start));
        var end = Math.max(start + 1, Math.min(src.length, errInfo.pos.end || start + 1));
        if (start < src.length) {
          msgHtml += '<span class="error-context">' +
            escapeHtml(src.slice(0, start)) +
            '<mark class="error-mark">' + escapeHtml(src.slice(start, end)) + '</mark>' +
            escapeHtml(src.slice(end)) +
          '</span>';
        }
      }
      $calcError.innerHTML = msgHtml;
      $calcError.hidden = false;
    }

    function clearCalcError() {
      $calcError.hidden = true;
      $calcError.innerHTML = "";
    }

    /* ---------- Calculator Evaluation ---------- */
    function evaluateLive(commit) {
      var raw = $exprInput.value;
      var trimmed = raw.trim();
      renderTokens(trimmed);

      if (!trimmed) {
        clearCalcError();
        $calcResult.textContent = "0";
        $calcResult.classList.remove("preview");
        currentResultText = "0";
        currentResultValue = 0;
        renderEmptySteps();
        return;
      }

      try {
        var res = engine.evaluateWithSteps(trimmed, getEvalContext());
        clearCalcError();

        // In live preview (not committed), don't mutate vars/funcs/ans/history yet
        if (!commit) {
          $calcResult.textContent = res.formatted;
          $calcResult.classList.add("preview");
          currentResultText = res.formatted;
          if (typeof res.value === "number") currentResultValue = res.value;
          renderSteps(res);
          return;
        }

        // Committed evaluation (Enter or =)
        $calcResult.textContent = res.formatted;
        $calcResult.classList.remove("preview");
        currentResultText = res.formatted;

        if (res.kind === "AssignVar") {
          state.vars[res.name] = res.value;
          state.ans = res.value;
          currentResultValue = res.value;
          showToast("Saved " + res.name + " = " + res.formatted);
        } else if (res.kind === "DefineFunc") {
          state.funcs[res.name] = {
            params: res.params,
            source: res.exprSource,
            ast: res.exprAst
          };
          showToast("Saved function " + res.name + "(" + res.params.join(", ") + ")");
          if (graphCtrl) graphCtrl.compileSeries(state.graphFunctions);
        } else {
          state.ans = res.value;
          currentResultValue = res.value;
        }

        state.history.unshift({
          id: String(Date.now()) + "_" + Math.random().toString(36).slice(2, 6),
          expr: trimmed,
          result: res.formatted,
          timestamp: Date.now()
        });
        state.history = state.history.slice(0, 60);
        histBrowseIdx = -1;

        storage.saveState(state);
        syncStatusUi();
        renderSteps(res);
        renderHistory();
        renderVariables();
      } catch (err) {
        var info = engine.friendlyError(err, trimmed);
        if (commit) {
          showCalcError(info, trimmed);
        } else {
          // While typing: show inline error only when input isn't obviously mid-typing (or show gentle preview)
          $calcResult.classList.add("preview");
          showCalcError(info, trimmed);
        }
      }
    }

    function insertText(text) {
      var el = $exprInput;
      var s = el.selectionStart != null ? el.selectionStart : el.value.length;
      var e = el.selectionEnd != null ? el.selectionEnd : el.value.length;
      el.value = el.value.slice(0, s) + text + el.value.slice(e);
      var pos = s + text.length;
      el.setSelectionRange(pos, pos);
      el.focus();
      pushUndo(el.value);
      histBrowseIdx = -1;
      evaluateLive(false);
    }

    function backspaceExpr() {
      var el = $exprInput;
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
      pushUndo(el.value);
      evaluateLive(false);
    }

    function clearExpr() {
      $exprInput.value = "";
      $exprInput.focus();
      pushUndo("");
      clearCalcError();
      evaluateLive(false);
    }

    function negateExpr() {
      var val = $exprInput.value;
      if (!val.trim()) {
        insertText("-");
        return;
      }
      var match = val.match(/(.*?)(\(?-\d*\.?\d+\)?|\d*\.?\d+)$/);
      if (match && !val.trim().startsWith("-(")) {
        // Toggle sign of trailing number or wrap expression
        var head = match[1];
        var tail = match[2];
        if (!head) {
          $exprInput.value = tail.startsWith("-") ? tail.slice(1) : "-" + tail;
          pushUndo($exprInput.value);
          evaluateLive(false);
          return;
        }
      }
      if (/^-\((.*)\)$/.test(val.trim())) {
        $exprInput.value = val.trim().slice(2, -1);
      } else {
        $exprInput.value = "-(" + val + ")";
      }
      pushUndo($exprInput.value);
      evaluateLive(false);
    }

    function toggleSecondMode() {
      secondMode = !secondMode;
      $secondBtn.classList.toggle("active-toggle", secondMode);
      $secondBtn.setAttribute("aria-pressed", secondMode ? "true" : "false");
      document.querySelectorAll("[data-ins2]").forEach(function (btn) {
        var lbl = secondMode ? btn.getAttribute("data-lbl2") : btn.getAttribute("data-lbl");
        if (lbl) btn.textContent = lbl;
      });
    }

    function handleMemory(action) {
      if (action === "mc") {
        state.memory = 0;
        storage.saveState(state);
        syncStatusUi();
        showToast("Memory cleared");
        return;
      }
      if (action === "mr") {
        insertText(formatOut(state.memory).replace(/,/g, ""));
        return;
      }
      var val = currentResultValue;
      if ($exprInput.value.trim()) {
        try {
          var res = engine.evaluateWithSteps($exprInput.value.trim(), getEvalContext());
          if (typeof res.value === "number") val = res.value;
        } catch (e) {}
      }
      if (action === "mplus") state.memory += val;
      if (action === "mminus") state.memory -= val;
      storage.saveState(state);
      syncStatusUi();
      showToast("Memory = " + formatOut(state.memory));
    }

    /* ---------- History & Variables ---------- */
    function renderHistory() {
      $historyCount.textContent = state.history.length + (state.history.length === 1 ? " entry" : " entries");
      if (!state.history.length) {
        $historyList.innerHTML = '<li class="empty-state">No calculations yet. Press <strong>=</strong> or <strong>Enter</strong> to save to history.</li>';
        return;
      }
      $historyList.innerHTML = state.history.map(function (item) {
        return '<li class="list-card" data-hist-id="' + escapeHtml(item.id) + '">' +
          '<button type="button" class="list-main" data-hist-use>' +
            '<div class="list-expr">' + escapeHtml(item.expr) + '</div>' +
            '<div class="list-res">= ' + escapeHtml(item.result) + '</div>' +
          '</button>' +
          '<div class="list-actions">' +
            '<button type="button" class="mini-action" data-hist-copy title="Copy result" aria-label="Copy result">Copy</button>' +
            '<button type="button" class="mini-action" data-hist-del title="Delete entry" aria-label="Delete entry">✕</button>' +
          '</div>' +
        '</li>';
      }).join("");
    }

    function renderVariables() {
      var varNames = Object.keys(state.vars);
      var fnNames = Object.keys(state.funcs);
      if (!varNames.length && !fnNames.length) {
        $varsList.innerHTML = '<li class="empty-state">No variables or functions yet. Try <code>a = 5</code> or <code>f(x) = x^2</code>.</li>';
        return;
      }

      var html = "";
      varNames.forEach(function (name) {
        var valStr = formatOut(state.vars[name]);
        html += '<li class="list-card" data-var-name="' + escapeHtml(name) + '">' +
          '<button type="button" class="list-main" data-var-use>' +
            '<div class="list-expr">Variable</div>' +
            '<div class="list-res">' + escapeHtml(name) + ' = ' + escapeHtml(valStr) + '</div>' +
          '</button>' +
          '<div class="list-actions">' +
            '<button type="button" class="mini-action" data-var-edit title="Edit variable">Edit</button>' +
            '<button type="button" class="mini-action" data-var-del title="Delete variable" aria-label="Delete ' + escapeHtml(name) + '">✕</button>' +
          '</div>' +
        '</li>';
      });

      fnNames.forEach(function (name) {
        var fn = state.funcs[name];
        var sig = name + "(" + fn.params.join(", ") + ")";
        html += '<li class="list-card" data-fn-name="' + escapeHtml(name) + '">' +
          '<button type="button" class="list-main" data-fn-use>' +
            '<div class="list-expr">Function</div>' +
            '<div class="list-res">' + escapeHtml(sig) + ' = ' + escapeHtml(fn.source) + '</div>' +
          '</button>' +
          '<div class="list-actions">' +
            (fn.params.length === 1 ? '<button type="button" class="mini-action" data-fn-plot title="Plot in Graph">Plot</button>' : '') +
            '<button type="button" class="mini-action" data-fn-edit title="Edit function">Edit</button>' +
            '<button type="button" class="mini-action" data-fn-del title="Delete function" aria-label="Delete ' + escapeHtml(name) + '">✕</button>' +
          '</div>' +
        '</li>';
      });

      $varsList.innerHTML = html;
    }

    /* ---------- Graph Tab ---------- */
    var graphCtrl = graphMod.createGraphController({
      canvas: $graphCanvas,
      tooltipEl: $graphTooltip,
      engine: engine,
      getEnv: getEvalContext
    });

    var graphCompileTimer = null;

    function renderGraphFunctionsList() {
      $graphFunctionsList.innerHTML = state.graphFunctions.map(function (fn, idx) {
        return '<div class="graph-fn-row" data-fn-id="' + escapeHtml(fn.id) + '">' +
          '<span class="fn-swatch" style="background:' + escapeHtml(fn.color) + '"></span>' +
          '<span class="fn-prefix">y' + (idx + 1) + ' =</span>' +
          '<input type="text" class="fn-input" value="' + escapeHtml(fn.expr) + '" placeholder="e.g. sin(x) or x^2 - 3" aria-label="Function ' + (idx + 1) + '">' +
          '<span class="fn-err" data-fn-err></span>' +
          '<button type="button" class="graph-mini-btn" data-fn-vis title="Toggle visibility" aria-label="Toggle visibility">' + (fn.visible !== false ? "👁" : "◌") + '</button>' +
          '<button type="button" class="graph-mini-btn" data-fn-remove title="Remove function" aria-label="Remove function">✕</button>' +
        '</div>';
      }).join("");
      syncGraphErrors(graphCtrl.compileSeries(state.graphFunctions));
    }

    function syncGraphErrors(statuses) {
      statuses.forEach(function (st) {
        var row = $graphFunctionsList.querySelector('[data-fn-id="' + st.id + '"]');
        if (!row) return;
        var errSpan = row.querySelector("[data-fn-err]");
        errSpan.textContent = st.error || "";
        errSpan.title = st.error || "";
      });
    }

    function addGraphFunction(expr) {
      var color = GRAPH_COLORS[state.graphFunctions.length % GRAPH_COLORS.length];
      state.graphFunctions.push({
        id: "fn_" + Date.now() + "_" + Math.random().toString(36).slice(2, 5),
        expr: expr || "",
        color: color,
        visible: true
      });
      storage.saveState(state);
      renderGraphFunctionsList();
    }

    /* ---------- Solver Tab ---------- */
    function runSolver(eqText) {
      var trimmed = (eqText || "").trim();
      $solverError.hidden = true;
      $solverError.textContent = "";

      if (!trimmed) {
        $solverResult.innerHTML = '<div class="empty-state"><p>Enter an equation with <code>=</code>, such as <code>x^2 - 5x + 6 = 0</code>.</p></div>';
        return;
      }

      try {
        var res = engine.solveEquation(trimmed, getEvalContext());
        var badgeClass = res.approximate ? "solver-badge approx" : "solver-badge";
        var badgeText = res.approximate
          ? "Approximate (numeric)"
          : res.kind === "quadratic-complex"
            ? "Exact (complex roots)"
            : res.kind === "identity"
              ? "Identity"
              : res.kind === "none"
                ? "No solution"
                : "Exact solution";

        var html = '<span class="' + badgeClass + '">' + escapeHtml(badgeText) + '</span>';

        if (res.solutions.length) {
          html += '<div class="solver-answers">' +
            res.solutions.map(function (s, idx) {
              var label = res.solutions.length > 1 && res.kind !== "identity"
                ? res.variable + (idx + 1) + " = " + s
                : res.kind === "identity" ? s : res.variable + " = " + s;
              return '<span class="solver-root-pill">' + escapeHtml(label) + '</span>';
            }).join("") +
          '</div>';
        }

        html += '<ol class="solver-working">' +
          res.steps.map(function (s) { return "<li>" + escapeHtml(s) + "</li>"; }).join("") +
        '</ol>';

        if (trimmed.indexOf("=") !== -1) {
          var parts = trimmed.split("=");
          if (parts.length === 2) {
            var diffExpr = "(" + parts[0].trim() + ") - (" + parts[1].trim() + ")";
            html += '<div style="margin-top:12px"><button type="button" class="chip-btn" id="plotSolvedBtn" data-plot-expr="' + escapeHtml(diffExpr) + '">Plot f(' + escapeHtml(res.variable) + ') in Graph</button></div>';
          }
        }

        $solverResult.innerHTML = html;
        var plotBtn = $("plotSolvedBtn");
        if (plotBtn) {
          plotBtn.addEventListener("click", function () {
            var expr = plotBtn.getAttribute("data-plot-expr");
            if (res.variable !== "x") {
              expr = expr.replace(new RegExp("\\b" + res.variable + "\\b", "g"), "x");
            }
            addGraphFunction(expr);
            switchMainTab("graphPanel");
            if (res.numericRoots && res.numericRoots.length) {
              var minR = Math.min.apply(null, res.numericRoots);
              var maxR = Math.max.apply(null, res.numericRoots);
              graphCtrl.focusRange(minR - 4, maxR + 4);
            }
          });
        }
      } catch (err) {
        var info = engine.friendlyError(err, trimmed);
        $solverError.textContent = info.message;
        $solverError.hidden = false;
      }
    }

    /* ---------- Convert Tab ---------- */
    function getActiveRates() {
      return currencyCache && currencyCache.rates ? currencyCache.rates : engine.DEFAULT_CURRENCY_RATES;
    }

    function updateCurrencyStatusUi(offlineFallback) {
      if (activeConvCategory !== "currency") {
        $currencyStatusBar.hidden = true;
        return;
      }
      $currencyStatusBar.hidden = false;
      if (currencyFetching) {
        $currencyMeta.textContent = "Updating live exchange rates...";
        return;
      }
      if (currencyCache && currencyCache.timestamp) {
        var d = new Date(currencyCache.timestamp);
        $currencyMeta.textContent = (offlineFallback ? "Offline (cached) · " : "Last updated: ") + d.toLocaleString();
      } else {
        $currencyMeta.textContent = "Offline fallback rates (built-in)";
      }
    }

    function maybeFetchCurrencyRates(force) {
      if (currencyFetching) return;
      var ageMs = currencyCache && currencyCache.timestamp ? Date.now() - currencyCache.timestamp : Infinity;
      if (!force && ageMs < 3600 * 1000) {
        updateCurrencyStatusUi(false);
        return;
      }
      currencyFetching = true;
      updateCurrencyStatusUi(false);
      fetch("https://open.er-api.com/v6/latest/USD")
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (data) {
          if (!data || !data.rates || !data.rates.USD) throw new Error("Invalid rates payload");
          currencyCache = { rates: data.rates, timestamp: Date.now(), source: "live" };
          storage.saveCurrencyCache(data.rates, currencyCache.timestamp, "live");
          currencyFetching = false;
          updateCurrencyStatusUi(false);
          recalcConversion("from");
          if (force) showToast("Exchange rates updated");
        })
        .catch(function () {
          currencyFetching = false;
          updateCurrencyStatusUi(true);
        });
    }

    function renderConvertCategories() {
      var keys = Object.keys(engine.UNIT_CATEGORIES);
      $convertCategories.innerHTML = keys.map(function (k) {
        var active = k === activeConvCategory;
        return '<button type="button" role="tab" class="cat-chip' + (active ? " active" : "") + '" data-cat="' + k + '" aria-selected="' + active + '">' +
          escapeHtml(engine.UNIT_CATEGORIES[k].label) +
        '</button>';
      }).join("");
    }

    function populateUnitSelects() {
      var cat = engine.UNIT_CATEGORIES[activeConvCategory];
      var keys = Object.keys(cat.units);
      var opts = keys.map(function (k) {
        var u = cat.units[k];
        return '<option value="' + escapeHtml(k) + '">' + escapeHtml(u.name + " (" + u.symbol + ")") + '</option>';
      }).join("");
      $convFromUnit.innerHTML = opts;
      $convToUnit.innerHTML = opts;
      $convFromUnit.value = cat.defaultFrom;
      $convToUnit.value = cat.defaultTo;
    }

    function recalcConversion(direction) {
      var fromU = $convFromUnit.value;
      var toU = $convToUnit.value;
      var rates = activeConvCategory === "currency" ? getActiveRates() : null;

      if (direction === "to") {
        var toVal = parseFloat($convToVal.value);
        if (!isFinite(toVal)) {
          $convFromVal.value = "";
          renderAllUnitsGrid(NaN);
          return;
        }
        var back = engine.convertUnit(activeConvCategory, toU, fromU, toVal, rates);
        $convFromVal.value = isFinite(back) ? Number(back.toPrecision(10)) : "";
        renderAllUnitsGrid(back);
      } else {
        var fromVal = parseFloat($convFromVal.value);
        if (!isFinite(fromVal)) {
          $convToVal.value = "";
          renderAllUnitsGrid(NaN);
          return;
        }
        var out = engine.convertUnit(activeConvCategory, fromU, toU, fromVal, rates);
        $convToVal.value = isFinite(out) ? Number(out.toPrecision(10)) : "";
        renderAllUnitsGrid(fromVal);
      }
    }

    function renderAllUnitsGrid(baseFromValue) {
      var fromU = $convFromUnit.value;
      var rates = activeConvCategory === "currency" ? getActiveRates() : null;
      var rows = engine.convertAllUnits(activeConvCategory, fromU, baseFromValue, rates);
      $allUnitsGrid.innerHTML = rows.map(function (r) {
        return '<button type="button" class="unit-card" data-copy-val="' + escapeHtml(r.formatted + " " + r.symbol) + '">' +
          '<span class="unit-card-val">' + escapeHtml(r.formatted) + ' <small>' + escapeHtml(r.symbol) + '</small></span>' +
          '<span class="unit-card-name">' + escapeHtml(r.name) + '</span>' +
        '</button>';
      }).join("");
    }

    function selectCategory(catKey) {
      activeConvCategory = catKey;
      renderConvertCategories();
      populateUnitSelects();
      updateCurrencyStatusUi(false);
      if (catKey === "currency") maybeFetchCurrencyRates(false);
      recalcConversion("from");
    }

    /* ---------- Event Wiring ---------- */
    // Main tabs
    document.querySelectorAll(".seg-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchMainTab(btn.getAttribute("data-main-tab"));
      });
    });

    // Side tabs
    document.querySelectorAll(".side-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchSideTab(btn.getAttribute("data-side-tab"));
      });
    });

    $sideDrawerToggle.addEventListener("click", function () {
      var collapsed = $sidePanel.classList.toggle("collapsed");
      $sideDrawerToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    });

    // Mobile scientific toggle
    $mobileSciToggle.addEventListener("click", function () {
      var open = $sciKeypad.classList.toggle("open");
      $mobileSciToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });

    // Angle & Copy & Memory
    $angleBadge.addEventListener("click", toggleAngleMode);
    $angleKeyBtn.addEventListener("click", toggleAngleMode);
    $graphAngleBtn.addEventListener("click", toggleAngleMode);

    $("copyResultBtn").addEventListener("click", function () {
      copyText(currentResultText, "Copied");
    });

    document.querySelectorAll("[data-mem]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        playFeedback();
        handleMemory(btn.getAttribute("data-mem"));
      });
    });

    // Calculator keypad
    document.querySelectorAll(".sci-keypad .key, .std-keypad .key").forEach(function (btn) {
      btn.addEventListener("click", function () {
        playFeedback();
        var act = btn.getAttribute("data-act");
        if (act === "second") { toggleSecondMode(); return; }
        if (act === "angle") { return; } // handled above
        if (act === "clear") { clearExpr(); return; }
        if (act === "back") { backspaceExpr(); return; }
        if (act === "negate") { negateExpr(); return; }
        if (act === "eq") { evaluateLive(true); return; }
        if (act === "ee") {
          var v = $exprInput.value;
          var pos = $exprInput.selectionStart != null ? $exprInput.selectionStart : v.length;
          var before = v.slice(0, pos);
          insertText(/[0-9.]$/.test(before) ? "e" : "1e");
          return;
        }
        var ins = secondMode && btn.hasAttribute("data-ins2")
          ? btn.getAttribute("data-ins2")
          : btn.getAttribute("data-ins");
        if (ins != null) insertText(ins);
      });
    });

    // Expression input typing + history arrows + Enter
    $exprInput.addEventListener("input", function () {
      pushUndo($exprInput.value);
      histBrowseIdx = -1;
      evaluateLive(false);
    });

    $exprInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        evaluateLive(true);
      } else if (e.key === "ArrowUp") {
        if (!state.history.length) return;
        e.preventDefault();
        if (histBrowseIdx === -1) histDraft = $exprInput.value;
        histBrowseIdx = Math.min(state.history.length - 1, histBrowseIdx + 1);
        $exprInput.value = state.history[histBrowseIdx].expr;
        evaluateLive(false);
      } else if (e.key === "ArrowDown") {
        if (histBrowseIdx === -1) return;
        e.preventDefault();
        histBrowseIdx--;
        $exprInput.value = histBrowseIdx === -1 ? histDraft : state.history[histBrowseIdx].expr;
        evaluateLive(false);
      }
    });

    // History actions
    $historyList.addEventListener("click", function (e) {
      var li = e.target.closest("[data-hist-id]");
      if (!li) return;
      var id = li.getAttribute("data-hist-id");
      var entry = state.history.find(function (h) { return h.id === id; });
      if (!entry) return;

      if (e.target.closest("[data-hist-del]")) {
        state.history = state.history.filter(function (h) { return h.id !== id; });
        storage.saveState(state);
        renderHistory();
      } else if (e.target.closest("[data-hist-copy]")) {
        copyText(entry.result, "Copied");
      } else if (e.target.closest("[data-hist-use]")) {
        $exprInput.value = entry.expr;
        pushUndo(entry.expr);
        switchMainTab("calcPanel");
        evaluateLive(false);
        $exprInput.focus();
      }
    });

    $("clearHistoryBtn").addEventListener("click", function () {
      state.history = [];
      storage.saveState(state);
      renderHistory();
      showToast("History cleared");
    });

    // Variables form & actions
    $varAddForm.addEventListener("submit", function (e) {
      e.preventDefault();
      $varFormError.hidden = true;
      var nameRaw = $varNameInput.value.trim();
      var exprRaw = $varExprInput.value.trim();
      if (!nameRaw || !exprRaw) {
        $varFormError.textContent = "Enter both a name (e.g. a or f(x)) and a value/expression.";
        $varFormError.hidden = false;
        return;
      }
      try {
        var combined = nameRaw + " = " + exprRaw;
        var res = engine.evaluateWithSteps(combined, getEvalContext());
        if (res.kind === "AssignVar") {
          state.vars[res.name] = res.value;
          showToast("Saved " + res.name + " = " + res.formatted);
        } else if (res.kind === "DefineFunc") {
          state.funcs[res.name] = { params: res.params, source: res.exprSource, ast: res.exprAst };
          showToast("Saved " + res.name + "(" + res.params.join(", ") + ")");
          if (graphCtrl) graphCtrl.compileSeries(state.graphFunctions);
        }
        storage.saveState(state);
        renderVariables();
        $varNameInput.value = "";
        $varExprInput.value = "";
        evaluateLive(false);
      } catch (err) {
        $varFormError.textContent = engine.friendlyError(err, exprRaw).message;
        $varFormError.hidden = false;
      }
    });

    $varsList.addEventListener("click", function (e) {
      var varLi = e.target.closest("[data-var-name]");
      if (varLi) {
        var vName = varLi.getAttribute("data-var-name");
        if (e.target.closest("[data-var-del]")) {
          delete state.vars[vName];
          storage.saveState(state);
          renderVariables();
          evaluateLive(false);
        } else if (e.target.closest("[data-var-edit]")) {
          $varNameInput.value = vName;
          $varExprInput.value = String(state.vars[vName]);
          $varExprInput.focus();
        } else if (e.target.closest("[data-var-use]")) {
          switchMainTab("calcPanel");
          insertText(vName);
        }
        return;
      }

      var fnLi = e.target.closest("[data-fn-name]");
      if (fnLi) {
        var fName = fnLi.getAttribute("data-fn-name");
        var fn = state.funcs[fName];
        if (!fn) return;
        if (e.target.closest("[data-fn-del]")) {
          delete state.funcs[fName];
          storage.saveState(state);
          renderVariables();
          if (graphCtrl) graphCtrl.compileSeries(state.graphFunctions);
          evaluateLive(false);
        } else if (e.target.closest("[data-fn-edit]")) {
          $varNameInput.value = fName + "(" + fn.params.join(", ") + ")";
          $varExprInput.value = fn.source;
          $varExprInput.focus();
        } else if (e.target.closest("[data-fn-plot]")) {
          addGraphFunction(fName + "(x)");
          switchMainTab("graphPanel");
        } else if (e.target.closest("[data-fn-use]")) {
          switchMainTab("calcPanel");
          insertText(fName + "(");
        }
      }
    });

    // Graph controls
    $("graphZoomIn").addEventListener("click", function () { graphCtrl.zoomIn(); });
    $("graphZoomOut").addEventListener("click", function () { graphCtrl.zoomOut(); });
    $("graphFit").addEventListener("click", function () { graphCtrl.resetView(); });
    $("graphAddBtn").addEventListener("click", function () { addGraphFunction(""); });

    $graphFunctionsList.addEventListener("input", function (e) {
      var input = e.target.closest(".fn-input");
      if (!input) return;
      var row = input.closest("[data-fn-id]");
      var id = row.getAttribute("data-fn-id");
      var item = state.graphFunctions.find(function (f) { return f.id === id; });
      if (!item) return;
      item.expr = input.value;
      storage.saveState(state);
      clearTimeout(graphCompileTimer);
      graphCompileTimer = setTimeout(function () {
        syncGraphErrors(graphCtrl.compileSeries(state.graphFunctions));
      }, 100);
    });

    $graphFunctionsList.addEventListener("click", function (e) {
      var row = e.target.closest("[data-fn-id]");
      if (!row) return;
      var id = row.getAttribute("data-fn-id");
      if (e.target.closest("[data-fn-remove]")) {
        if (state.graphFunctions.length <= 1) {
          state.graphFunctions[0].expr = "";
        } else {
          state.graphFunctions = state.graphFunctions.filter(function (f) { return f.id !== id; });
        }
        storage.saveState(state);
        renderGraphFunctionsList();
      } else if (e.target.closest("[data-fn-vis]")) {
        var item = state.graphFunctions.find(function (f) { return f.id === id; });
        if (item) {
          item.visible = item.visible === false;
          storage.saveState(state);
          renderGraphFunctionsList();
        }
      }
    });

    // Solver controls
    $solverForm.addEventListener("submit", function (e) {
      e.preventDefault();
      runSolver($solverInput.value);
    });

    document.querySelectorAll("[data-solve]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var eq = chip.getAttribute("data-solve");
        $solverInput.value = eq;
        runSolver(eq);
      });
    });

    // Convert controls
    $convertCategories.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-cat]");
      if (!btn) return;
      selectCategory(btn.getAttribute("data-cat"));
    });

    $convFromVal.addEventListener("input", function () { recalcConversion("from"); });
    $convToVal.addEventListener("input", function () { recalcConversion("to"); });
    $convFromUnit.addEventListener("change", function () { recalcConversion("from"); });
    $convToUnit.addEventListener("change", function () { recalcConversion("from"); });

    $convSwapBtn.addEventListener("click", function () {
      var tmp = $convFromUnit.value;
      $convFromUnit.value = $convToUnit.value;
      $convToUnit.value = tmp;
      recalcConversion("from");
    });

    $refreshRatesBtn.addEventListener("click", function () {
      maybeFetchCurrencyRates(true);
    });

    $allUnitsGrid.addEventListener("click", function (e) {
      var card = e.target.closest("[data-copy-val]");
      if (!card) return;
      copyText(card.getAttribute("data-copy-val"), "Copied");
    });

    // Modals
    function openModal(dlg) {
      if (dlg && dlg.showModal) dlg.showModal();
    }
    function closeAllModals() {
      [$shortcutsDialog, $settingsDialog, $aboutDialog].forEach(function (d) {
        if (d && d.open) d.close();
      });
    }

    $("shortcutsBtn").addEventListener("click", function () { openModal($shortcutsDialog); });
    $("settingsBtn").addEventListener("click", function () { openModal($settingsDialog); });
    $("aboutBtn").addEventListener("click", function () { openModal($aboutDialog); });

    document.querySelectorAll("[data-close-modal]").forEach(function (btn) {
      btn.addEventListener("click", closeAllModals);
    });

    [$shortcutsDialog, $settingsDialog, $aboutDialog].forEach(function (dlg) {
      dlg.addEventListener("click", function (e) {
        if (e.target === dlg) dlg.close();
      });
    });

    // Settings controls
    $settingTheme.addEventListener("change", function () {
      state.settings.theme = $settingTheme.value;
      storage.saveState(state);
      applyTheme();
    });

    $settingAngle.addEventListener("change", function () {
      state.settings.angleMode = $settingAngle.value;
      storage.saveState(state);
      syncStatusUi();
      evaluateLive(false);
      if (graphCtrl) graphCtrl.redraw();
    });

    $settingPrecision.addEventListener("input", function () {
      state.settings.precision = Number($settingPrecision.value);
      $precisionVal.textContent = state.settings.precision;
      storage.saveState(state);
      evaluateLive(false);
    });

    $settingGrouping.addEventListener("change", function () {
      state.settings.grouping = $settingGrouping.checked;
      storage.saveState(state);
      syncStatusUi();
      evaluateLive(false);
    });

    $settingHaptics.addEventListener("change", function () {
      state.settings.haptics = $settingHaptics.checked;
      storage.saveState(state);
    });

    $("resetDataBtn").addEventListener("click", function () {
      storage.resetAll();
      state = storage.loadState();
      currencyCache = null;
      $exprInput.value = "";
      undoStack = [""];
      undoIndex = 0;
      applyTheme();
      syncStatusUi();
      renderEmptySteps();
      renderHistory();
      renderVariables();
      renderGraphFunctionsList();
      selectCategory(activeConvCategory);
      closeAllModals();
      showToast("All saved data reset");
    });

    /* ---------- Global Keyboard Shortcuts ---------- */
    document.addEventListener("keydown", function (e) {
      var modalOpen = ($shortcutsDialog && $shortcutsDialog.open) ||
                      ($settingsDialog && $settingsDialog.open) ||
                      ($aboutDialog && $aboutDialog.open);
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      var inField = tag === "input" || tag === "textarea" || tag === "select";

      if (e.key === "Escape") {
        if (modalOpen) {
          closeAllModals();
        } else if (activeMainTab === "calcPanel") {
          clearExpr();
        }
        return;
      }

      if (modalOpen) return;

      if (e.key === "?" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        openModal($shortcutsDialog);
        return;
      }

      // Tab shortcuts: Alt+1..4 anywhere, or 1..4 when outside text fields
      var tabMap = { "1": "calcPanel", "2": "graphPanel", "3": "solverPanel", "4": "convertPanel" };
      if (tabMap[e.key] && (e.altKey || (!inField && !e.ctrlKey && !e.metaKey))) {
        e.preventDefault();
        switchMainTab(tabMap[e.key]);
        return;
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        var k = e.key.toLowerCase();
        if (k === "z" && activeMainTab === "calcPanel") {
          e.preventDefault();
          if (e.shiftKey) redoExpr();
          else undoExpr();
          return;
        }
        if (k === "y" && activeMainTab === "calcPanel") {
          e.preventDefault();
          redoExpr();
          return;
        }
        if (k === "c" && activeMainTab === "calcPanel") {
          var sel = window.getSelection ? window.getSelection().toString() : "";
          var inputSel = $exprInput.selectionStart !== $exprInput.selectionEnd;
          if (!sel && !inputSel) {
            e.preventDefault();
            copyText(currentResultText, "Copied");
          }
          return;
        }
      }

      // Direct typing into Calculator expression bar when not focused in another field
      if (activeMainTab === "calcPanel" && !inField && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === "Enter") {
          e.preventDefault();
          evaluateLive(true);
        } else if (e.key === "Backspace") {
          e.preventDefault();
          backspaceExpr();
        } else if (e.key.length === 1 && /^[0-9a-zA-Z+\-*/^().,%!=]$/.test(e.key)) {
          e.preventDefault();
          insertText(e.key);
        }
      }
    });

    /* ---------- Initial Render & Placeholder Rotation ---------- */
    applyTheme();
    syncStatusUi();
    renderEmptySteps();
    renderHistory();
    renderVariables();
    renderGraphFunctionsList();
    selectCategory("length");

    setInterval(function () {
      if (document.activeElement !== $exprInput && !$exprInput.value) {
        hintIdx = (hintIdx + 1) % HINT_EXAMPLES.length;
        $exprInput.placeholder = HINT_EXAMPLES[hintIdx];
      }
    }, 4000);
  }

  root.LexicalcUI = {
    createApp: createApp
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
