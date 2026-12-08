/* ============================================================================
 * graph.js
 * Interactive Canvas function plotter powered by LexicalcEngine (Jison AST).
 * Supports pan, wheel & pinch zoom, hover/touch value readout, multi-curve
 * colors, adaptive grid, discontinuity detection, and theme-aware redraws.
 * ============================================================================ */
(function (root) {
  "use strict";

  function niceStep(rawStep) {
    var pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
    var norm = rawStep / pow10;
    var nice;
    if (norm < 1.5) nice = 1;
    else if (norm < 3.5) nice = 2;
    else if (norm < 7.5) nice = 5;
    else nice = 10;
    return nice * pow10;
  }

  function formatAxisTick(v, step) {
    if (Math.abs(v) < step * 1e-6) return "0";
    if (Math.abs(v) >= 1e5 || (Math.abs(v) > 0 && Math.abs(v) < 1e-3)) {
      return v.toExponential(1).replace(/\.0+e/, "e");
    }
    var decimals = step < 1 ? Math.min(5, Math.ceil(-Math.log10(step)) + 1) : 0;
    return Number(v.toFixed(decimals)).toString();
  }

  function createGraphController(options) {
    var canvas = options.canvas;
    var tooltipEl = options.tooltipEl;
    var getEnv = options.getEnv;
    var engine = options.engine;

    var ctx = canvas.getContext("2d");
    var view = { cx: 0, cy: 0, scaleX: 48, scaleY: 48 }; // pixels per unit
    var series = []; // [{ id, expr, ast, error, color, visible }]
    var hover = null; // { px, py }
    var dragging = false;
    var dragStart = null;
    var pointers = new Map();
    var pinchPrevDist = null;
    var rafPending = false;
    var resizeTimer = null;

    function compileSeries(items) {
      series = items.map(function (item) {
        var entry = {
          id: item.id,
          expr: item.expr || "",
          color: item.color || "#ff7a1a",
          visible: item.visible !== false,
          ast: null,
          error: null
        };
        var trimmed = entry.expr.trim();
        if (!trimmed) return entry;
        try {
          var ast = engine.parse(trimmed, { equationMode: false });
          if (ast.type === "AssignVar" || ast.type === "DefineFunc" || ast.type === "Equation" || ast.type === "InvalidAssign") {
            entry.error = "Enter an expression in terms of x";
          } else {
            entry.ast = ast;
          }
        } catch (err) {
          entry.error = engine.friendlyError(err, trimmed).message;
        }
        return entry;
      });
      scheduleDraw();
      return series.map(function (s) {
        return { id: s.id, error: s.error };
      });
    }

    function getBounds(w, h) {
      var halfW = (w / 2) / view.scaleX;
      var halfH = (h / 2) / view.scaleY;
      return {
        xMin: view.cx - halfW,
        xMax: view.cx + halfW,
        yMin: view.cy - halfH,
        yMax: view.cy + halfH
      };
    }

    function worldToScreen(wx, wy, w, h) {
      return {
        x: w / 2 + (wx - view.cx) * view.scaleX,
        y: h / 2 - (wy - view.cy) * view.scaleY
      };
    }

    function screenToWorld(sx, sy, w, h) {
      return {
        x: view.cx + (sx - w / 2) / view.scaleX,
        y: view.cy - (sy - h / 2) / view.scaleY
      };
    }

    function evalAt(ast, xVal, env) {
      var vars = Object.assign({}, env.vars || {});
      vars.x = xVal;
      try {
        var y = engine.evalAst(ast, {
          angleMode: env.angleMode,
          vars: vars,
          funcs: env.funcs || {},
          ans: env.ans || 0
        });
        return typeof y === "number" && isFinite(y) ? y : NaN;
      } catch (e) {
        return NaN;
      }
    }

    function readThemeColors() {
      var cs = getComputedStyle(document.documentElement);
      return {
        bg: cs.getPropertyValue("--graph-bg").trim() || "#111318",
        gridMinor: cs.getPropertyValue("--graph-grid").trim() || "rgba(255,255,255,0.05)",
        gridMajor: cs.getPropertyValue("--graph-grid-major").trim() || "rgba(255,255,255,0.12)",
        axis: cs.getPropertyValue("--graph-axis").trim() || "rgba(255,255,255,0.38)",
        label: cs.getPropertyValue("--graph-label").trim() || "#9ca3af"
      };
    }

    function draw() {
      rafPending = false;
      var rect = canvas.getBoundingClientRect();
      var w = rect.width;
      var h = rect.height;
      if (w <= 0 || h <= 0) return;

      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      var targetW = Math.round(w * dpr);
      var targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      var colors = readThemeColors();
      ctx.fillStyle = colors.bg;
      ctx.fillRect(0, 0, w, h);

      var b = getBounds(w, h);
      var majorStepX = niceStep(85 / view.scaleX);
      var majorStepY = niceStep(75 / view.scaleY);
      var minorStepX = majorStepX / 5;
      var minorStepY = majorStepY / 5;

      // Minor grid
      ctx.strokeStyle = colors.gridMinor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      var xStartMinor = Math.floor(b.xMin / minorStepX) * minorStepX;
      for (var gx = xStartMinor; gx <= b.xMax; gx += minorStepX) {
        var sx = worldToScreen(gx, 0, w, h).x;
        ctx.moveTo(Math.round(sx) + 0.5, 0);
        ctx.lineTo(Math.round(sx) + 0.5, h);
      }
      var yStartMinor = Math.floor(b.yMin / minorStepY) * minorStepY;
      for (var gy = yStartMinor; gy <= b.yMax; gy += minorStepY) {
        var sy = worldToScreen(0, gy, w, h).y;
        ctx.moveTo(0, Math.round(sy) + 0.5);
        ctx.lineTo(w, Math.round(sy) + 0.5);
      }
      ctx.stroke();

      // Major grid
      ctx.strokeStyle = colors.gridMajor;
      ctx.beginPath();
      var xStart = Math.floor(b.xMin / majorStepX) * majorStepX;
      for (var mx = xStart; mx <= b.xMax; mx += majorStepX) {
        var msx = worldToScreen(mx, 0, w, h).x;
        ctx.moveTo(Math.round(msx) + 0.5, 0);
        ctx.lineTo(Math.round(msx) + 0.5, h);
      }
      var yStart = Math.floor(b.yMin / majorStepY) * majorStepY;
      for (var my = yStart; my <= b.yMax; my += majorStepY) {
        var msy = worldToScreen(0, my, w, h).y;
        ctx.moveTo(0, Math.round(msy) + 0.5);
        ctx.lineTo(w, Math.round(msy) + 0.5);
      }
      ctx.stroke();

      // Axes
      var origin = worldToScreen(0, 0, w, h);
      ctx.strokeStyle = colors.axis;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (origin.x >= 0 && origin.x <= w) {
        ctx.moveTo(origin.x, 0);
        ctx.lineTo(origin.x, h);
      }
      if (origin.y >= 0 && origin.y <= h) {
        ctx.moveTo(0, origin.y);
        ctx.lineTo(w, origin.y);
      }
      ctx.stroke();

      // Tick labels
      ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = colors.label;
      var axisY = Math.max(14, Math.min(h - 14, origin.y));
      var axisX = Math.max(8, Math.min(w - 42, origin.x));

      ctx.textAlign = "center";
      ctx.textBaseline = origin.y > h - 22 ? "bottom" : "top";
      for (var tx = xStart; tx <= b.xMax; tx += majorStepX) {
        if (Math.abs(tx) < majorStepX * 1e-6) continue;
        var tsx = worldToScreen(tx, 0, w, h).x;
        if (tsx < 18 || tsx > w - 18) continue;
        var yOffset = origin.y > h - 22 ? -6 : 6;
        ctx.fillText(formatAxisTick(tx, majorStepX), tsx, axisY + yOffset);
      }

      ctx.textAlign = origin.x < 44 ? "left" : "right";
      ctx.textBaseline = "middle";
      for (var ty = yStart; ty <= b.yMax; ty += majorStepY) {
        if (Math.abs(ty) < majorStepY * 1e-6) continue;
        var tsy = worldToScreen(0, ty, w, h).y;
        if (tsy < 12 || tsy > h - 12) continue;
        var xOffset = origin.x < 44 ? 6 : -6;
        ctx.fillText(formatAxisTick(ty, majorStepY), axisX + xOffset, tsy);
      }

      // Plot each function
      var env = getEnv();
      var ySpan = b.yMax - b.yMin;
      var samples = Math.max(320, Math.min(1400, Math.round(w * 1.5)));

      series.forEach(function (fn) {
        if (!fn.visible || !fn.ast) return;
        ctx.strokeStyle = fn.color;
        ctx.lineWidth = 2.4;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.beginPath();

        var drawing = false;
        var prevY = NaN;
        var prevSy = NaN;

        for (var i = 0; i <= samples; i++) {
          var sx = (i / samples) * w;
          var wx = screenToWorld(sx, 0, w, h).x;
          var wy = evalAt(fn.ast, wx, env);

          if (!isFinite(wy)) {
            drawing = false;
            prevY = NaN;
            prevSy = NaN;
            continue;
          }

          var sy = worldToScreen(wx, wy, w, h).y;
          // Discontinuity guard (e.g. tan(x), 1/x): break path on asymptote jump
          var jump = isFinite(prevY) ? Math.abs(wy - prevY) : 0;
          var signFlipJump = isFinite(prevY) && (wy * prevY < 0) && jump > ySpan * 0.75;
          var extremeJump = isFinite(prevSy) && Math.abs(sy - prevSy) > h * 1.35 && jump > ySpan * 1.1;

          if (!drawing || signFlipJump || extremeJump) {
            ctx.moveTo(sx, sy);
            drawing = true;
          } else {
            ctx.lineTo(sx, sy);
          }

          prevY = wy;
          prevSy = sy;
        }
        ctx.stroke();
      });

      // Hover crosshair & point readout
      if (hover) {
        var worldHover = screenToWorld(hover.px, hover.py, w, h);
        var best = null;
        var bestDist = Infinity;

        series.forEach(function (fn) {
          if (!fn.visible || !fn.ast) return;
          var wy = evalAt(fn.ast, worldHover.x, env);
          if (!isFinite(wy)) return;
          var sy = worldToScreen(worldHover.x, wy, w, h).y;
          var d = Math.abs(sy - hover.py);
          if (d < bestDist && sy >= -30 && sy <= h + 30) {
            bestDist = d;
            best = { fn: fn, x: worldHover.x, y: wy, sx: hover.px, sy: sy };
          }
        });

        ctx.strokeStyle = colors.axis;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hover.px, 0);
        ctx.lineTo(hover.px, h);
        ctx.stroke();
        ctx.setLineDash([]);

        if (best) {
          ctx.fillStyle = best.fn.color;
          ctx.beginPath();
          ctx.arc(best.sx, best.sy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = colors.bg;
          ctx.lineWidth = 2;
          ctx.stroke();

          if (tooltipEl) {
            tooltipEl.hidden = false;
            tooltipEl.textContent = "x = " + engine.formatNumber(best.x, { precision: 5 }) +
              ", y = " + engine.formatNumber(best.y, { precision: 5 });
            var txPos = Math.min(w - 170, Math.max(10, best.sx + 12));
            var tyPos = Math.max(10, Math.min(h - 36, best.sy - 32));
            tooltipEl.style.left = txPos + "px";
            tooltipEl.style.top = tyPos + "px";
          }
        } else if (tooltipEl) {
          tooltipEl.hidden = false;
          tooltipEl.textContent = "x = " + engine.formatNumber(worldHover.x, { precision: 5 });
          tooltipEl.style.left = Math.min(w - 140, Math.max(10, hover.px + 12)) + "px";
          tooltipEl.style.top = Math.max(10, hover.py - 28) + "px";
        }
      } else if (tooltipEl) {
        tooltipEl.hidden = true;
      }

      ctx.restore();
    }

    function scheduleDraw() {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(draw);
    }

    function zoomBy(factor, anchorX, anchorY) {
      var rect = canvas.getBoundingClientRect();
      var w = rect.width || 1;
      var h = rect.height || 1;
      var ax = anchorX != null ? anchorX : w / 2;
      var ay = anchorY != null ? anchorY : h / 2;

      var before = screenToWorld(ax, ay, w, h);
      var newScaleX = Math.max(4, Math.min(5000, view.scaleX * factor));
      var newScaleY = Math.max(4, Math.min(5000, view.scaleY * factor));
      view.scaleX = newScaleX;
      view.scaleY = newScaleY;
      var after = screenToWorld(ax, ay, w, h);

      view.cx += before.x - after.x;
      view.cy += before.y - after.y;
      scheduleDraw();
    }

    function resetView() {
      var rect = canvas.getBoundingClientRect();
      var w = rect.width || 600;
      var baseScale = Math.max(24, Math.min(64, w / 16));
      view = { cx: 0, cy: 0, scaleX: baseScale, scaleY: baseScale };
      scheduleDraw();
    }

    function focusRange(xMin, xMax) {
      var rect = canvas.getBoundingClientRect();
      var w = rect.width || 600;
      var span = Math.max(4, xMax - xMin);
      var sc = Math.max(12, Math.min(120, (w * 0.78) / span));
      view = { cx: (xMin + xMax) / 2, cy: 0, scaleX: sc, scaleY: sc };
      scheduleDraw();
    }

    /* Pointer & wheel interactions */
    canvas.addEventListener("pointerdown", function (e) {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        dragging = true;
        dragStart = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
      } else if (pointers.size === 2) {
        dragging = false;
        var pts = Array.from(pointers.values());
        pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });

    canvas.addEventListener("pointermove", function (e) {
      var rect = canvas.getBoundingClientRect();
      var px = e.clientX - rect.left;
      var py = e.clientY - rect.top;

      if (pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        var dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchPrevDist && dist > 0) {
          var midX = ((pts[0].x + pts[1].x) / 2) - rect.left;
          var midY = ((pts[0].y + pts[1].y) / 2) - rect.top;
          zoomBy(dist / pinchPrevDist, midX, midY);
        }
        pinchPrevDist = dist;
        return;
      }

      if (dragging && dragStart) {
        view.cx = dragStart.cx - (e.clientX - dragStart.x) / view.scaleX;
        view.cy = dragStart.cy + (e.clientY - dragStart.y) / view.scaleY;
        hover = { px: px, py: py };
        scheduleDraw();
      } else {
        hover = { px: px, py: py };
        scheduleDraw();
      }
    });

    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchPrevDist = null;
      if (pointers.size === 0) dragging = false;
    }

    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("pointerleave", function () {
      if (!dragging) {
        hover = null;
        scheduleDraw();
      }
    });

    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    function onResize() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(scheduleDraw, 60);
    }

    if (typeof ResizeObserver !== "undefined") {
      var ro = new ResizeObserver(onResize);
      ro.observe(canvas);
    } else {
      window.addEventListener("resize", onResize);
    }

    return {
      compileSeries: compileSeries,
      zoomIn: function () { zoomBy(1.3); },
      zoomOut: function () { zoomBy(1 / 1.3); },
      resetView: resetView,
      focusRange: focusRange,
      redraw: scheduleDraw
    };
  }

  root.LexicalcGraph = {
    createGraphController: createGraphController
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
