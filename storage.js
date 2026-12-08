/* ============================================================================
 * storage.js
 * Safe localStorage persistence for Lexicalc settings, history, variables,
 * user functions, memory, graph functions, and offline currency rates.
 * ============================================================================ */
(function (root) {
  "use strict";

  var KEYS = {
    STATE: "lexicalc_state_v1",
    CURRENCY: "lexicalc_currency_v1"
  };

  var DEFAULT_SETTINGS = {
    theme: "dark",
    angleMode: "RAD",
    precision: 12,
    grouping: false,
    haptics: true
  };

  var DEFAULT_GRAPH_FUNCTIONS = [
    { id: "fn_1", expr: "sin(x)", color: "#ff7a1a", visible: true },
    { id: "fn_2", expr: "0.25*x^2 - 1", color: "#38bdf8", visible: true }
  ];

  function safeGet(key) {
    try {
      if (typeof localStorage === "undefined") return null;
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      if (typeof localStorage === "undefined") return false;
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.removeItem(key);
    } catch (e) {
      // ignore storage errors
    }
  }

  function loadState() {
    var saved = safeGet(KEYS.STATE);
    if (!saved || typeof saved !== "object") saved = {};

    var settings = Object.assign({}, DEFAULT_SETTINGS, saved.settings || {});
    if (["dark", "light", "system"].indexOf(settings.theme) === -1) settings.theme = "dark";
    if (settings.angleMode !== "RAD" && settings.angleMode !== "DEG") settings.angleMode = "RAD";
    settings.precision = Math.max(2, Math.min(14, Number(settings.precision) || 12));
    settings.grouping = !!settings.grouping;
    settings.haptics = settings.haptics !== false;

    var history = Array.isArray(saved.history) ? saved.history.slice(0, 60) : [];
    var vars = saved.vars && typeof saved.vars === "object" ? saved.vars : {};
    var funcs = saved.funcs && typeof saved.funcs === "object" ? saved.funcs : {};
    var memory = typeof saved.memory === "number" && isFinite(saved.memory) ? saved.memory : 0;
    var ans = typeof saved.ans === "number" && isFinite(saved.ans) ? saved.ans : 0;
    var graphFunctions = Array.isArray(saved.graphFunctions) && saved.graphFunctions.length
      ? saved.graphFunctions
      : DEFAULT_GRAPH_FUNCTIONS.map(function (item) { return Object.assign({}, item); });

    return {
      settings: settings,
      history: history,
      vars: vars,
      funcs: funcs,
      memory: memory,
      ans: ans,
      graphFunctions: graphFunctions
    };
  }

  function saveState(state) {
    var funcsSerial = {};
    if (state.funcs) {
      Object.keys(state.funcs).forEach(function (k) {
        var fn = state.funcs[k];
        if (fn && fn.source && Array.isArray(fn.params)) {
          funcsSerial[k] = { params: fn.params, source: fn.source };
        }
      });
    }

    return safeSet(KEYS.STATE, {
      settings: state.settings,
      history: (state.history || []).slice(0, 60),
      vars: state.vars || {},
      funcs: funcsSerial,
      memory: typeof state.memory === "number" ? state.memory : 0,
      ans: typeof state.ans === "number" ? state.ans : 0,
      graphFunctions: state.graphFunctions || []
    });
  }

  function loadCurrencyCache() {
    var data = safeGet(KEYS.CURRENCY);
    if (!data || !data.rates || typeof data.rates !== "object") return null;
    return data;
  }

  function saveCurrencyCache(rates, timestamp, source) {
    return safeSet(KEYS.CURRENCY, {
      rates: rates,
      timestamp: timestamp || Date.now(),
      source: source || "live"
    });
  }

  function resetAll() {
    safeRemove(KEYS.STATE);
    safeRemove(KEYS.CURRENCY);
  }

  root.LexicalcStorage = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_GRAPH_FUNCTIONS: DEFAULT_GRAPH_FUNCTIONS,
    loadState: loadState,
    saveState: saveState,
    loadCurrencyCache: loadCurrencyCache,
    saveCurrencyCache: saveCurrencyCache,
    resetAll: resetAll
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
