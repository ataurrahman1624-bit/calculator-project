/* ============================================================================
 * app.js
 * Application bootstrap wiring the Jison parser, LexicalcEngine,
 * LexicalcStorage, LexicalcGraph, and LexicalcUI.
 * ============================================================================ */
(function () {
  "use strict";

  function boot() {
    if (!window.parser || !window.LexicalcEngine || !window.LexicalcStorage || !window.LexicalcGraph || !window.LexicalcUI) {
      return;
    }
    window.LexicalcEngine.setParser(window.parser);
    window.LexicalcUI.createApp({
      engine: window.LexicalcEngine,
      storage: window.LexicalcStorage,
      graph: window.LexicalcGraph
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
