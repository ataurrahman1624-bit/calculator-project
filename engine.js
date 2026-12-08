/* ============================================================================
 * engine.js
 * Pure mathematical & compiler engine built on top of the Jison Lex/Yacc
 * parser (parser.js). Zero DOM dependencies so it runs identically in the
 * browser and in Node tests.
 *
 * Responsibilities:
 *  - Install the implicit-multiplication token pre-pass on parser.lexer
 *  - Parse expressions / assignments / equations into an AST via Jison
 *  - Map raw Jison parse errors into user-friendly messages with positions
 *  - Evaluate ASTs without eval() or new Function()
 *  - Generate precedence-ordered step-by-step reductions
 *  - Solve linear, quadratic (including complex roots), and numeric equations
 *  - Convert units across 12 categories (with currency rate helpers)
 * ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(root.parser || null);
  } else {
    root.LexicalcEngine = factory(root.parser);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (initialParser) {
  "use strict";

  var parserRef = initialParser;

  function setParser(p) {
    parserRef = p;
    installImplicitMultiplication(p);
  }

  /* ---------- Implicit multiplication token pre-pass ---------- */
  function tokenName(p, tok) {
    if (typeof tok === "number") {
      return (p.terminals_ && p.terminals_[tok]) || String(tok);
    }
    return String(tok);
  }

  function installImplicitMultiplication(p) {
    if (!p || !p.lexer || p.lexer.__implicitWrapped) return;
    var lexer = p.lexer;
    var origSetInput = lexer.setInput;
    var origLex = lexer.lex;

    var PREV_OK = {
      NUMBER: 1, PI: 1, E: 1, ANS: 1, RAND: 1, IDENTIFIER: 1,
      ")": 1, "!": 1, "%": 1
    };
    var NEXT_OK = {
      NUMBER: 1, PI: 1, E: 1, ANS: 1, RAND: 1, IDENTIFIER: 1, FUNC: 1, "(": 1
    };

    var prevName = null;
    var pending = null;
    var lexDepth = 0;

    lexer.setInput = function (input, yy) {
      prevName = null;
      pending = null;
      lexDepth = 0;
      p._lastLexLoc = null;
      return origSetInput.call(this, input, yy);
    };

    lexer.lex = function () {
      lexDepth++;
      try {
        if (lexDepth > 1) {
          return origLex.call(this);
        }

        if (pending) {
          var item = pending;
          pending = null;
          this.yytext = item.yytext;
          this.yylloc = item.yylloc;
          this.yyleng = item.yyleng;
          p._lastLexLoc = item.yylloc ? {
            first_column: item.yylloc.first_column,
            last_column: item.yylloc.last_column
          } : null;
          prevName = item.name;
          return item.rawTok;
        }

        var rawTok = origLex.call(this);
        var name = tokenName(p, rawTok);

        if (
          prevName &&
          PREV_OK[prevName] &&
          NEXT_OK[name] &&
          !(prevName === "NUMBER" && name === "NUMBER") &&
          !(prevName === "IDENTIFIER" && name === "(") &&
          !(prevName === "RAND" && name === "(")
        ) {
          pending = {
            rawTok: rawTok,
            name: name,
            yytext: this.yytext,
            yylloc: this.yylloc ? Object.assign({}, this.yylloc) : null,
            yyleng: this.yyleng
          };
          this.yytext = "*";
          this.yyleng = 1;
          prevName = "*";
          p._lastLexLoc = pending.yylloc ? {
            first_column: pending.yylloc.first_column,
            last_column: pending.yylloc.first_column + 1
          } : null;
          return "*";
        }

        p._lastLexLoc = this.yylloc ? {
          first_column: this.yylloc.first_column,
          last_column: this.yylloc.last_column
        } : null;
        prevName = name;
        return rawTok;
      } finally {
        lexDepth--;
      }
    };

    lexer.__implicitWrapped = true;
  }

  if (parserRef) {
    installImplicitMultiplication(parserRef);
  }

  /* ---------- Number formatting ---------- */
  function formatNumber(n, options) {
    options = options || {};
    if (typeof n !== "number") return String(n);
    if (!isFinite(n)) return n > 0 ? "\u221e" : n < 0 ? "-\u221e" : "NaN";
    if (Object.is(n, -0) || Math.abs(n) < 1e-14) n = 0;

    var precision = typeof options.precision === "number" ? options.precision : 12;
    precision = Math.max(2, Math.min(15, precision));

    var abs = Math.abs(n);
    var str;
    if (abs !== 0 && (abs >= 1e12 || abs < Math.pow(10, -Math.min(precision - 2, 8)))) {
      str = n.toExponential(Math.max(2, Math.min(8, precision - 2))).replace(/\.?0+e/, "e");
    } else {
      var rounded = Number(n.toPrecision(precision));
      if (Object.is(rounded, -0)) rounded = 0;
      str = String(rounded);
    }

    if (options.grouping && str.indexOf("e") === -1) {
      var parts = str.split(".");
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      str = parts.join(".");
    }
    return str;
  }

  /* ---------- Parse & tokenize via Jison ---------- */
  function ensureParser() {
    if (!parserRef) {
      throw new Error("Jison parser is not loaded");
    }
    installImplicitMultiplication(parserRef);
    return parserRef;
  }

  function tokenize(src, options) {
    var p = ensureParser();
    options = options || {};
    p.yy = p.yy || {};
    p.yy.equationMode = !!options.equationMode;
    p.lexer.yy = p.yy;
    p.lexer.setInput(String(src || ""), p.yy);
    var tokens = [];
    var t;
    while (true) {
      t = p.lexer.lex();
      if (t === "EOF" || t === 1) break;
      tokens.push({
        type: tokenName(p, t),
        text: p.lexer.yytext,
        loc: p.lexer.yylloc ? {
          start: p.lexer.yylloc.first_column,
          end: p.lexer.yylloc.last_column
        } : null
      });
    }
    return tokens;
  }

  function parse(src, options) {
    var p = ensureParser();
    options = options || {};
    var text = String(src == null ? "" : src).trim();
    if (!text) {
      throw new Error("Enter an expression");
    }
    p.yy = p.yy || {};
    p.yy.equationMode = !!options.equationMode;
    p.yy.parseError = function (msg, hash) {
      var err = new Error(msg);
      if (p._lastLexLoc) {
        hash = Object.assign({}, hash, { tokenLoc: p._lastLexLoc });
      }
      err.hash = hash;
      throw err;
    };
    return p.parse(text);
  }

  /* ---------- Friendly parse errors ---------- */
  function countParens(src) {
    var open = 0;
    for (var i = 0; i < src.length; i++) {
      if (src[i] === "(") open++;
      else if (src[i] === ")") open--;
    }
    return open;
  }

  function prevNonSpaceChar(src, idx) {
    for (var i = idx - 1; i >= 0; i--) {
      if (!/\s/.test(src[i])) return src[i];
    }
    return null;
  }

  function friendlyError(err, src) {
    var raw = String((err && err.message) || err || "Invalid expression");
    var hash = err && err.hash ? err.hash : null;
    var trimmed = String(src || "").trim();
    var pos = null;

    var errLoc = hash && (hash.tokenLoc || hash.loc);
    if (errLoc) {
      pos = {
        start: typeof errLoc.first_column === "number" ? errLoc.first_column : 0,
        end: typeof errLoc.last_column === "number" ? errLoc.last_column : 0
      };
    }

    if (!hash) {
      return { message: raw.split("\n")[0], pos: pos };
    }

    var tok = hash.token;
    var tokText = hash.text || tok;
    var expected = Array.isArray(hash.expected) ? hash.expected : [];

    if (tok === "INVALID") {
      return {
        message: "Unexpected character '" + tokText + "'",
        pos: pos
      };
    }

    if (tok === ")") {
      return {
        message: "Unexpected closing parenthesis ')'",
        pos: pos
      };
    }

    if (tok === "EOF") {
      if (countParens(trimmed) > 0 || expected.indexOf("')'") !== -1) {
        return {
          message: "Missing closing parenthesis ')'",
          pos: { start: Math.max(0, trimmed.length - 1), end: trimmed.length }
        };
      }
      return {
        message: "Incomplete expression at end of input",
        pos: { start: Math.max(0, trimmed.length - 1), end: trimmed.length }
      };
    }

    if (expected.indexOf("')'") !== -1 && countParens(trimmed) > 0 && tok !== "COMMA") {
      return {
        message: "Missing closing parenthesis ')'",
        pos: pos
      };
    }

    var ops = ["+", "-", "*", "/", "^", "MOD", "OF", "%", "!", "EQUALS", "ASSIGN"];
    if (ops.indexOf(tok) !== -1 && pos) {
      var prev = prevNonSpaceChar(trimmed, pos.start);
      if (prev && "+-*/^(=,".indexOf(prev) !== -1) {
        return {
          message: "Unexpected '" + tokText + "' after '" + prev + "'",
          pos: pos
        };
      }
      if (!prev) {
        return {
          message: "Expression cannot start with '" + tokText + "'",
          pos: pos
        };
      }
    }

    if (tok === "COMMA") {
      return {
        message: "Unexpected comma ',' outside function arguments",
        pos: pos
      };
    }

    if (/Parse error|Expecting/i.test(raw)) {
      return {
        message: "Unexpected '" + tokText + "'",
        pos: pos
      };
    }

    return { message: raw.split("\n")[0], pos: pos };
  }

  /* ---------- Semantic math operations ---------- */
  function factorial(n) {
    if (!isFinite(n) || n < 0 || Math.floor(n) !== n) {
      throw new Error("Factorial requires a non-negative integer");
    }
    if (n > 170) return Infinity;
    var r = 1;
    for (var i = 2; i <= n; i++) r *= i;
    return r;
  }

  function nCr(n, r) {
    if (!isFinite(n) || !isFinite(r) || n < 0 || r < 0 || Math.floor(n) !== n || Math.floor(r) !== r) {
      throw new Error("nCr requires non-negative integers");
    }
    if (r > n) throw new Error("In nCr(n, r), r cannot exceed n");
    if (r === 0 || r === n) return 1;
    r = Math.min(r, n - r);
    var res = 1;
    for (var i = 1; i <= r; i++) {
      res = (res * (n - r + i)) / i;
    }
    return Math.round(res);
  }

  function nPr(n, r) {
    if (!isFinite(n) || !isFinite(r) || n < 0 || r < 0 || Math.floor(n) !== n || Math.floor(r) !== r) {
      throw new Error("nPr requires non-negative integers");
    }
    if (r > n) throw new Error("In nPr(n, r), r cannot exceed n");
    var res = 1;
    for (var i = 0; i < r; i++) {
      res *= (n - i);
    }
    return res;
  }

  function callBuiltin(name, args, angleMode) {
    var fn = name.toLowerCase();
    var toRad = angleMode === "DEG" ? Math.PI / 180 : 1;
    var fromRad = angleMode === "DEG" ? 180 / Math.PI : 1;

    function needArgs(count) {
      if (args.length !== count) {
        throw new Error(name + "() expects " + count + " argument" + (count === 1 ? "" : "s"));
      }
    }

    switch (fn) {
      case "sin":
        needArgs(1);
        return Math.sin(args[0] * toRad);
      case "cos":
        needArgs(1);
        return Math.cos(args[0] * toRad);
      case "tan": {
        needArgs(1);
        var rad = args[0] * toRad;
        var cosV = Math.cos(rad);
        if (Math.abs(cosV) < 1e-15) {
          throw new Error("tan is undefined at odd multiples of " + (angleMode === "DEG" ? "90\u00b0" : "\u03c0/2"));
        }
        return Math.tan(rad);
      }
      case "asin":
        needArgs(1);
        if (args[0] < -1 || args[0] > 1) throw new Error("asin input must be between -1 and 1");
        return Math.asin(args[0]) * fromRad;
      case "acos":
        needArgs(1);
        if (args[0] < -1 || args[0] > 1) throw new Error("acos input must be between -1 and 1");
        return Math.acos(args[0]) * fromRad;
      case "atan":
        needArgs(1);
        return Math.atan(args[0]) * fromRad;
      case "sinh":
        needArgs(1);
        return Math.sinh(args[0]);
      case "cosh":
        needArgs(1);
        return Math.cosh(args[0]);
      case "tanh":
        needArgs(1);
        return Math.tanh(args[0]);
      case "asinh":
        needArgs(1);
        return Math.asinh(args[0]);
      case "acosh":
        needArgs(1);
        if (args[0] < 1) throw new Error("acosh input must be >= 1");
        return Math.acosh(args[0]);
      case "atanh":
        needArgs(1);
        if (args[0] <= -1 || args[0] >= 1) throw new Error("atanh input must be strictly between -1 and 1");
        return Math.atanh(args[0]);
      case "sqrt":
        needArgs(1);
        if (args[0] < 0) throw new Error("Square root of a negative number");
        return Math.sqrt(args[0]);
      case "cbrt":
        needArgs(1);
        return Math.cbrt(args[0]);
      case "log":
      case "log10":
        if (args.length === 1) {
          if (args[0] <= 0) throw new Error("Logarithm needs a positive number");
          return Math.log10(args[0]);
        }
        if (args.length === 2 && fn === "log") {
          if (args[0] <= 0 || args[1] <= 0 || args[1] === 1) {
            throw new Error("Invalid logarithm base or argument");
          }
          return Math.log(args[0]) / Math.log(args[1]);
        }
        throw new Error("log() expects 1 or 2 arguments");
      case "log2":
        needArgs(1);
        if (args[0] <= 0) throw new Error("Logarithm needs a positive number");
        return Math.log2(args[0]);
      case "ln":
        needArgs(1);
        if (args[0] <= 0) throw new Error("Natural logarithm needs a positive number");
        return Math.log(args[0]);
      case "exp":
        needArgs(1);
        return Math.exp(args[0]);
      case "abs":
        needArgs(1);
        return Math.abs(args[0]);
      case "floor":
        needArgs(1);
        return Math.floor(args[0]);
      case "ceil":
        needArgs(1);
        return Math.ceil(args[0]);
      case "round":
        needArgs(1);
        return Math.round(args[0]);
      case "fact":
        needArgs(1);
        return factorial(args[0]);
      case "ncr":
        needArgs(2);
        return nCr(args[0], args[1]);
      case "npr":
        needArgs(2);
        return nPr(args[0], args[1]);
      case "pow":
        needArgs(2);
        return Math.pow(args[0], args[1]);
      case "max":
        if (args.length < 1) throw new Error("max() needs at least 1 argument");
        return Math.max.apply(null, args);
      case "min":
        if (args.length < 1) throw new Error("min() needs at least 1 argument");
        return Math.min.apply(null, args);
      case "rand":
        if (args.length === 0) return Math.random();
        if (args.length === 1) return Math.random() * args[0];
        if (args.length === 2) return args[0] + Math.random() * (args[1] - args[0]);
        throw new Error("rand() expects 0, 1, or 2 arguments");
      default:
        return null;
    }
  }

  var BUILTIN_FUNCS = {
    sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1,
    sinh: 1, cosh: 1, tanh: 1, asinh: 1, acosh: 1, atanh: 1,
    sqrt: 1, cbrt: 1, log: 1, log10: 1, log2: 1, ln: 1, exp: 1,
    abs: 1, floor: 1, ceil: 1, round: 1, fact: 1, ncr: 1, npr: 1,
    pow: 1, max: 1, min: 1, rand: 1
  };

  function applyBinary(op, a, b) {
    switch (op) {
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/":
        if (b === 0) throw new Error("Division by zero");
        return a / b;
      case "mod":
        if (b === 0) throw new Error("Modulo by zero");
        return ((a % b) + b) % b;
      case "^": {
        var r = Math.pow(a, b);
        if (isNaN(r)) throw new Error("Result is undefined or complex");
        return r;
      }
      default:
        throw new Error("Unknown operator: " + op);
    }
  }

  /* ---------- Direct AST evaluator (for Graph, Solver, & verification) ---------- */
  function evalAst(node, ctx, depth) {
    ctx = ctx || {};
    depth = depth || 0;
    if (depth > 64) throw new Error("Maximum recursion depth exceeded");

    var angleMode = ctx.angleMode || "RAD";
    var vars = ctx.vars || {};
    var funcs = ctx.funcs || {};
    var ans = typeof ctx.ans === "number" ? ctx.ans : 0;

    switch (node.type) {
      case "Number":
        return node.value;

      case "Const":
        if (node.name === "pi") return Math.PI;
        if (node.name === "e") return Math.E;
        if (node.name === "ans") return ans;
        throw new Error("Unknown constant: " + node.name);

      case "Var":
        if (Object.prototype.hasOwnProperty.call(vars, node.name)) {
          return vars[node.name];
        }
        throw new Error("Undefined variable '" + node.name + "'");

      case "Paren":
        return evalAst(node.expr, ctx, depth);

      case "Unary": {
        var v = evalAst(node.expr, ctx, depth);
        return node.op === "-" ? -v : +v;
      }

      case "Postfix": {
        var val = evalAst(node.expr, ctx, depth);
        return node.op === "!" ? factorial(val) : val / 100;
      }

      case "PercentOf": {
        var rightVal = evalAst(node.right, ctx, depth);
        if (node.left.type === "Postfix" && node.left.op === "%") {
          return (evalAst(node.left.expr, ctx, depth) / 100) * rightVal;
        }
        return (evalAst(node.left, ctx, depth) / 100) * rightVal;
      }

      case "Binary": {
        if ((node.op === "+" || node.op === "-") && node.right.type === "Postfix" && node.right.op === "%") {
          var base = evalAst(node.left, ctx, depth);
          var pct = evalAst(node.right.expr, ctx, depth);
          var delta = base * (pct / 100);
          return node.op === "+" ? base + delta : base - delta;
        }
        var l = evalAst(node.left, ctx, depth);
        var r = evalAst(node.right, ctx, depth);
        return applyBinary(node.op, l, r);
      }

      case "Call": {
        var lower = node.name.toLowerCase();
        var argVals = node.args.map(function (a) { return evalAst(a, ctx, depth); });
        if (BUILTIN_FUNCS[lower] && !node.isIdentCall) {
          return callBuiltin(lower, argVals, angleMode);
        }
        if (Object.prototype.hasOwnProperty.call(funcs, node.name)) {
          var userFn = funcs[node.name];
          if (argVals.length !== userFn.params.length) {
            throw new Error(node.name + "() expects " + userFn.params.length + " argument(s)");
          }
          var childVars = Object.assign({}, vars);
          for (var i = 0; i < userFn.params.length; i++) {
            childVars[userFn.params[i]] = argVals[i];
          }
          return evalAst(userFn.ast, {
            angleMode: angleMode,
            vars: childVars,
            funcs: funcs,
            ans: ans
          }, depth + 1);
        }
        if (BUILTIN_FUNCS[lower]) {
          return callBuiltin(lower, argVals, angleMode);
        }
        if (node.isIdentCall && argVals.length === 1 && Object.prototype.hasOwnProperty.call(vars, node.name)) {
          return vars[node.name] * argVals[0];
        }
        throw new Error("Unknown function '" + node.name + "'");
      }

      default:
        throw new Error("Cannot evaluate node type: " + node.type);
    }
  }

  /* ---------- AST Cloning & Rendering for Steps ---------- */
  function cloneAst(node) {
    if (!node || typeof node !== "object") return node;
    var copy = {};
    for (var k in node) {
      if (Object.prototype.hasOwnProperty.call(node, k)) {
        if (k === "pos") continue;
        var val = node[k];
        if (Array.isArray(val)) {
          copy[k] = val.map(cloneAst);
        } else if (val && typeof val === "object") {
          copy[k] = cloneAst(val);
        } else {
          copy[k] = val;
        }
      }
    }
    return copy;
  }

  var DISPLAY_OPS = { "+": "+", "-": "\u2212", "*": "\u00d7", "/": "\u00f7", "^": "^", "mod": "mod" };

  function needsNegParen(node) {
    return node.type === "Number" && node.value < 0;
  }

  function renderAstParts(node, highlightId, fmtOpts) {
    var parts = [];
    function pushText(t) {
      if (parts.length && !parts[parts.length - 1].highlight) {
        parts[parts.length - 1].text += t;
      } else {
        parts.push({ text: t, highlight: false });
      }
    }

    function walk(n) {
      if (n.type === "Number") {
        var numStr = n.stepId != null ? formatNumber(n.value, fmtOpts) : (n.raw != null ? n.raw : formatNumber(n.value, fmtOpts));
        if (highlightId != null && n.stepId === highlightId) {
          parts.push({ text: numStr, highlight: true });
        } else {
          pushText(numStr);
        }
        return;
      }
      if (n.type === "Const") {
        pushText(n.name === "pi" ? "\u03c0" : n.name === "ans" ? "Ans" : n.name);
        return;
      }
      if (n.type === "Var") {
        pushText(n.name);
        return;
      }
      if (n.type === "Paren") {
        pushText("(");
        walk(n.expr);
        pushText(")");
        return;
      }
      if (n.type === "Unary") {
        pushText(n.op === "-" ? "\u2212" : "+");
        if (n.expr.type === "Binary" || n.expr.type === "Unary") {
          pushText("(");
          walk(n.expr);
          pushText(")");
        } else {
          walk(n.expr);
        }
        return;
      }
      if (n.type === "Postfix") {
        if (needsNegParen(n.expr) || n.expr.type === "Binary" || n.expr.type === "Unary") {
          pushText("(");
          walk(n.expr);
          pushText(")");
        } else {
          walk(n.expr);
        }
        pushText(n.op);
        return;
      }
      if (n.type === "PercentOf") {
        walk(n.left);
        pushText(" of ");
        walk(n.right);
        return;
      }
      if (n.type === "Binary") {
        var wrapLeft = n.op === "^" && needsNegParen(n.left);
        if (wrapLeft) pushText("(");
        walk(n.left);
        if (wrapLeft) pushText(")");
        pushText(" " + (DISPLAY_OPS[n.op] || n.op) + " ");
        var wrapRight = (n.op === "+" || n.op === "-" || n.op === "*" || n.op === "/") && needsNegParen(n.right);
        if (wrapRight) pushText("(");
        walk(n.right);
        if (wrapRight) pushText(")");
        return;
      }
      if (n.type === "Call") {
        pushText(n.name + "(");
        for (var i = 0; i < n.args.length; i++) {
          if (i > 0) pushText(", ");
          walk(n.args[i]);
        }
        pushText(")");
      }
    }

    walk(node);
    return parts;
  }

  function partsToText(parts) {
    return parts.map(function (p) { return p.text; }).join("");
  }

  function formatOpLabel(node, resultVal, ctx, fmtOpts) {
    var angleMode = (ctx && ctx.angleMode) || "RAD";
    switch (node.type) {
      case "Const":
        return (node.name === "pi" ? "\u03c0" : node.name === "ans" ? "Ans" : "e") + " = " + formatNumber(resultVal, fmtOpts);
      case "Var":
        return node.name + " = " + formatNumber(resultVal, fmtOpts);
      case "Paren":
        return "(" + formatNumber(node.expr.value, fmtOpts) + ") = " + formatNumber(resultVal, fmtOpts);
      case "Unary":
        return (node.op === "-" ? "\u2212" : "+") + formatNumber(node.expr.value, fmtOpts) + " = " + formatNumber(resultVal, fmtOpts);
      case "Postfix":
        return formatNumber(node.expr.value, fmtOpts) + node.op + " = " + formatNumber(resultVal, fmtOpts);
      case "PercentOf": {
        var pVal = node.left.type === "Postfix" ? node.left.expr.value : node.left.value;
        return formatNumber(pVal, fmtOpts) + "% of " + formatNumber(node.right.value, fmtOpts) + " = " + formatNumber(resultVal, fmtOpts);
      }
      case "Binary": {
        var l = formatNumber(node.left.value, fmtOpts);
        var r = formatNumber(node.right.value, fmtOpts);
        return l + " " + (DISPLAY_OPS[node.op] || node.op) + " " + r + " = " + formatNumber(resultVal, fmtOpts);
      }
      case "Call": {
        var argStr = node.args.map(function (a) { return formatNumber(a.value, fmtOpts); }).join(", ");
        var unit = /sin|cos|tan/.test(node.name.toLowerCase()) && !/^a/.test(node.name.toLowerCase()) && !/h$/.test(node.name.toLowerCase()) && angleMode === "DEG" ? "\u00b0" : "";
        return node.name + "(" + argStr + unit + ") = " + formatNumber(resultVal, fmtOpts);
      }
      default:
        return formatNumber(resultVal, fmtOpts);
    }
  }

  function explainStep(node, insideParen) {
    if (insideParen && node.type !== "Const" && node.type !== "Var") {
      return "Evaluate expressions inside parentheses first";
    }
    switch (node.type) {
      case "Const":
        if (node.name === "pi") return "Substitute the mathematical constant \u03c0";
        if (node.name === "e") return "Substitute Euler's number e";
        return "Substitute the previous answer (Ans)";
      case "Var":
        return "Substitute stored variable '" + node.name + "'";
      case "Paren":
        return "Remove redundant parentheses";
      case "Unary":
        return "Apply the unary " + (node.op === "-" ? "negative" : "positive") + " sign";
      case "Postfix":
        return node.op === "!" ? "Compute factorial before arithmetic operations" : "Convert percentage by dividing by 100";
      case "PercentOf":
        return "Convert percentage to decimal and multiply by the target value";
      case "Call": {
        var fn = node.name.toLowerCase();
        if (fn === "sqrt" || fn === "cbrt") return "Evaluate the root function";
        if (/sin|cos|tan/.test(fn)) return "Evaluate the trigonometric function";
        if (/log|ln/.test(fn)) return "Evaluate the logarithm";
        if (fn === "ncr" || fn === "npr") return "Compute combinatorics value";
        return "Evaluate function " + node.name + "()";
      }
      case "Binary":
        if (node.op === "^") return "Exponents are evaluated before multiplication and addition";
        if (node.op === "*" || node.op === "/") return "Multiplication and division come before addition and subtraction";
        if (node.op === "mod") return "Modulo computes the remainder after division";
        return "Addition and subtraction are evaluated left to right";
      default:
        return "Simplify expression";
    }
  }

  /* Find the next single AST node to reduce according to precedence order */
  function findNextReduction(root) {
    var candidates = [];
    var orderCounter = 0;

    function visit(node, parent, key, idx, parenDepth) {
      var myOrder = orderCounter++;
      var nextParenDepth = node.type === "Paren" ? parenDepth + 1 : parenDepth;

      if (node.type === "Number") return;

      if (node.type === "Const" || node.type === "Var") {
        candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 7, order: myOrder, kind: "subst" });
        return;
      }

      if (node.type === "Paren") {
        if (node.expr.type === "Number") {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 8, order: myOrder, kind: "unwrap" });
          return;
        }
        visit(node.expr, node, "expr", -1, nextParenDepth);
        return;
      }

      if (node.type === "Unary") {
        if (node.expr.type === "Number") {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 2, order: myOrder, kind: "normal" });
        } else {
          visit(node.expr, node, "expr", -1, parenDepth);
        }
        return;
      }

      if (node.type === "Postfix") {
        if (node.expr.type === "Number") {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 5, order: myOrder, kind: "normal" });
        } else {
          visit(node.expr, node, "expr", -1, parenDepth);
        }
        return;
      }

      if (node.type === "PercentOf") {
        var leftNum = node.left.type === "Number" || (node.left.type === "Postfix" && node.left.op === "%" && node.left.expr.type === "Number");
        if (leftNum && node.right.type === "Number") {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 6, order: myOrder, kind: "normal" });
        } else {
          if (!leftNum) visit(node.left, node, "left", -1, parenDepth);
          if (node.right.type !== "Number") visit(node.right, node, "right", -1, parenDepth);
        }
        return;
      }

      if (node.type === "Call") {
        var allNums = node.args.every(function (a) { return a.type === "Number"; });
        if (allNums) {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 4, order: myOrder, kind: "normal" });
        } else {
          for (var i = 0; i < node.args.length; i++) {
            visit(node.args[i], node, "args", i, parenDepth + 1);
          }
        }
        return;
      }

      if (node.type === "Binary") {
        // Special calculator percentage addition/subtraction: 200 + 10%
        if ((node.op === "+" || node.op === "-") && node.left.type === "Number" && node.right.type === "Postfix" && node.right.op === "%" && node.right.expr.type === "Number") {
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: 6, order: myOrder, kind: "pctBase" });
          return;
        }
        if (node.left.type === "Number" && node.right.type === "Number") {
          var tier = node.op === "^" ? 3 : (node.op === "*" || node.op === "/" || node.op === "mod") ? 1 : 0;
          candidates.push({ node: node, parent: parent, key: key, idx: idx, depth: parenDepth, tier: tier, order: myOrder, kind: "normal" });
        } else {
          visit(node.left, node, "left", -1, parenDepth);
          visit(node.right, node, "right", -1, parenDepth);
        }
      }
    }

    visit(root, null, null, -1, 0);
    if (!candidates.length) return null;

    candidates.sort(function (a, b) {
      if (b.depth !== a.depth) return b.depth - a.depth;
      if (b.tier !== a.tier) return b.tier - a.tier;
      // Right-associative power: rightmost first
      if (a.tier === 3 && b.tier === 3) return b.order - a.order;
      return a.order - b.order;
    });

    return candidates[0];
  }

  function evaluateWithSteps(src, ctx) {
    ctx = ctx || {};
    var fmtOpts = { precision: ctx.precision || 12, grouping: !!ctx.grouping };
    var parsed = parse(src, { equationMode: false });

    if (parsed.type === "InvalidAssign") {
      throw new Error("Left side of '=' must be a variable (a = 5) or function (f(x) = x^2). Use Solver tab for equations.");
    }
    if (parsed.type === "Equation") {
      throw new Error("Use the Solver tab to solve equations");
    }

    if (parsed.type === "DefineFunc") {
      var fnName = parsed.name;
      if (BUILTIN_FUNCS[fnName.toLowerCase()]) {
        throw new Error("Cannot overwrite built-in function '" + fnName + "'");
      }
      var exprText = partsToText(renderAstParts(parsed.expr, null, fmtOpts));
      var defText = fnName + "(" + parsed.params.join(", ") + ") = " + exprText;
      return {
        kind: "DefineFunc",
        name: fnName,
        params: parsed.params,
        exprAst: parsed.expr,
        exprSource: exprText,
        value: null,
        formatted: defText,
        startText: defText,
        steps: [{
          index: 1,
          exprParts: [{ text: defText, highlight: true }],
          exprText: defText,
          operation: "Store " + fnName + "(" + parsed.params.join(", ") + ")",
          reason: "Saved user-defined function (usable in Calculator and Graph)"
        }]
      };
    }

    var assignName = null;
    var workAst = parsed;
    if (parsed.type === "AssignVar") {
      assignName = parsed.name;
      if (assignName.toLowerCase() === "ans" || assignName.toLowerCase() === "pi" || assignName.toLowerCase() === "e") {
        throw new Error("Cannot overwrite built-in constant '" + assignName + "'");
      }
      workAst = parsed.expr;
    }

    var working = cloneAst(workAst);
    var startText = partsToText(renderAstParts(working, null, fmtOpts));
    var steps = [];
    var stepCounter = 1;
    var maxSteps = 120;

    while (working.type !== "Number" && stepCounter <= maxSteps) {
      var target = findNextReduction(working);
      if (!target) break;

      var node = target.node;
      var newNode;
      var opLabel;
      var reason;
      var insideParen = target.depth > 0;

      if (target.kind === "pctBase") {
        var baseVal = node.left.value;
        var pctVal = node.right.expr.value;
        var delta = baseVal * (pctVal / 100);
        var pctReplacement = { type: "Number", value: delta, stepId: stepCounter };
        node.right = pctReplacement;
        opLabel = formatNumber(pctVal, fmtOpts) + "% of " + formatNumber(baseVal, fmtOpts) + " = " + formatNumber(delta, fmtOpts);
        reason = "Calculate " + formatNumber(pctVal, fmtOpts) + "% of the base value " + formatNumber(baseVal, fmtOpts);
      } else {
        var resultVal = evalAst(node, ctx, 0);
        if (typeof resultVal !== "number" || isNaN(resultVal)) {
          throw new Error("Invalid numeric result");
        }
        newNode = { type: "Number", value: resultVal, stepId: stepCounter };
        opLabel = formatOpLabel(node, resultVal, ctx, fmtOpts);
        reason = explainStep(node, insideParen);

        // If target's immediate parent is Paren and we just reduced its sole child, unwrap Paren too
        var replaceParent = target.parent;
        var replaceKey = target.key;
        var replaceIdx = target.idx;

        if (replaceParent && replaceParent.type === "Paren" && target.kind !== "subst") {
          // Wait: attach this step inside parent's parent so (3 + 4) collapses cleanly to [7]
          var replaced = false;
          (function replaceParen(cur, p, k, i) {
            if (replaced) return;
            if (cur === replaceParent) {
              if (!p) working = newNode;
              else if (k === "args") p.args[i] = newNode;
              else p[k] = newNode;
              replaced = true;
              return;
            }
            if (cur.left) replaceParen(cur.left, cur, "left", -1);
            if (cur.right) replaceParen(cur.right, cur, "right", -1);
            if (cur.expr) replaceParen(cur.expr, cur, "expr", -1);
            if (cur.args) {
              for (var j = 0; j < cur.args.length; j++) replaceParen(cur.args[j], cur, "args", j);
            }
          })(working, null, null, -1);
        } else {
          if (!replaceParent) {
            working = newNode;
          } else if (replaceKey === "args") {
            replaceParent.args[replaceIdx] = newNode;
          } else {
            replaceParent[replaceKey] = newNode;
          }
        }
      }

      var exprParts = renderAstParts(working, stepCounter, fmtOpts);
      steps.push({
        index: stepCounter,
        exprParts: exprParts,
        exprText: partsToText(exprParts),
        operation: opLabel,
        reason: reason
      });
      stepCounter++;
    }

    var finalValue = working.type === "Number" ? working.value : evalAst(workAst, ctx, 0);
    if (typeof finalValue !== "number" || isNaN(finalValue)) {
      throw new Error("Invalid numeric result");
    }

    var formatted = formatNumber(finalValue, fmtOpts);

    if (assignName) {
      steps.push({
        index: stepCounter,
        exprParts: [{ text: assignName + " = ", highlight: false }, { text: formatted, highlight: true }],
        exprText: assignName + " = " + formatted,
        operation: "Store " + assignName + " = " + formatted,
        reason: "Assign value to variable '" + assignName + "'"
      });
    }

    return {
      kind: assignName ? "AssignVar" : "Expression",
      name: assignName,
      ast: parsed,
      value: finalValue,
      formatted: formatted,
      startText: assignName ? assignName + " = " + startText : startText,
      steps: steps
    };
  }

  /* ---------- Equation Solver (Exact Linear/Quadratic + Numeric Roots) ---------- */
  function collectUnknowns(node, knownVars, set) {
    set = set || {};
    if (!node) return set;
    if (node.type === "Var") {
      if (!Object.prototype.hasOwnProperty.call(knownVars, node.name)) {
        set[node.name] = true;
      }
      return set;
    }
    if (node.left) collectUnknowns(node.left, knownVars, set);
    if (node.right) collectUnknowns(node.right, knownVars, set);
    if (node.expr) collectUnknowns(node.expr, knownVars, set);
    if (node.args) {
      for (var i = 0; i < node.args.length; i++) collectUnknowns(node.args[i], knownVars, set);
    }
    return set;
  }

  function polyAdd(a, b, sign) {
    return [a[0] + sign * b[0], a[1] + sign * b[1], a[2] + sign * b[2]];
  }

  function polyMul(a, b) {
    var degA = a[2] !== 0 ? 2 : a[1] !== 0 ? 1 : 0;
    var degB = b[2] !== 0 ? 2 : b[1] !== 0 ? 1 : 0;
    if (degA + degB > 2) return null;
    return [
      a[0] * b[0],
      a[0] * b[1] + a[1] * b[0],
      a[0] * b[2] + a[1] * b[1] + a[2] * b[0]
    ];
  }

  function extractPoly2(node, varName, ctx) {
    if (!node) return null;
    switch (node.type) {
      case "Number":
      case "Const":
        return [evalAst(node, ctx), 0, 0];
      case "Var":
        if (node.name === varName) return [0, 1, 0];
        return [evalAst(node, ctx), 0, 0];
      case "Paren":
        return extractPoly2(node.expr, varName, ctx);
      case "Unary": {
        var u = extractPoly2(node.expr, varName, ctx);
        if (!u) return null;
        return node.op === "-" ? [-u[0], -u[1], -u[2]] : u;
      }
      case "Binary": {
        var l = extractPoly2(node.left, varName, ctx);
        var r = extractPoly2(node.right, varName, ctx);
        if (!l || !r) return null;
        if (node.op === "+") return polyAdd(l, r, 1);
        if (node.op === "-") return polyAdd(l, r, -1);
        if (node.op === "*") return polyMul(l, r);
        if (node.op === "/") {
          if (r[1] !== 0 || r[2] !== 0) return null;
          if (r[0] === 0) throw new Error("Division by zero");
          return [l[0] / r[0], l[1] / r[0], l[2] / r[0]];
        }
        if (node.op === "^") {
          if (r[1] !== 0 || r[2] !== 0) return null;
          var exp = r[0];
          if (l[1] === 0 && l[2] === 0) {
            return [Math.pow(l[0], exp), 0, 0];
          }
          if (exp === 0) return [1, 0, 0];
          if (exp === 1) return l;
          if (exp === 2) return polyMul(l, l);
          return null;
        }
        return null;
      }
      case "Postfix":
      case "PercentOf":
      case "Call": {
        // Constant only if independent of varName
        var unk = collectUnknowns(node, ctx.vars || {});
        if (unk[varName]) return null;
        return [evalAst(node, ctx), 0, 0];
      }
      default:
        return null;
    }
  }

  function solveEquation(src, ctx) {
    ctx = ctx || {};
    var fmtOpts = { precision: ctx.precision || 10, grouping: false };
    var ast = parse(src, { equationMode: true });
    if (ast.type !== "Equation") {
      throw new Error("Equation must include '=' (for example: x^2 - 5x + 6 = 0)");
    }

    var varsCopy = Object.assign({}, ctx.vars || {});
    // Prefer treating x as unknown unless absent
    var rawVars = collectUnknowns(ast, {});
    var unknownsObj = collectUnknowns(ast, varsCopy);
    var unknowns = Object.keys(unknownsObj);

    if (unknowns.length === 0 && rawVars.x) {
      delete varsCopy.x;
      unknowns = ["x"];
    }

    if (unknowns.length > 1) {
      throw new Error("Multiple unknowns (" + unknowns.join(", ") + "). Enter an equation with 1 variable.");
    }

    var varName = unknowns.length === 1 ? unknowns[0] : "x";
    var evalCtx = { angleMode: ctx.angleMode || "RAD", vars: varsCopy, funcs: ctx.funcs || {}, ans: ctx.ans || 0 };

    if (unknowns.length === 0) {
      var diffConst = evalAst(ast.left, evalCtx) - evalAst(ast.right, evalCtx);
      if (Math.abs(diffConst) < 1e-9) {
        return {
          kind: "identity",
          variable: varName,
          approximate: false,
          solutions: ["All real numbers"],
          steps: ["Both sides evaluate to the same value (" + formatNumber(evalAst(ast.left, evalCtx), fmtOpts) + ")"]
        };
      }
      return {
        kind: "none",
        variable: varName,
        approximate: false,
        solutions: [],
        steps: [
          "Left side = " + formatNumber(evalAst(ast.left, evalCtx), fmtOpts) + ", Right side = " + formatNumber(evalAst(ast.right, evalCtx), fmtOpts),
          "No solution exists because the two sides are unequal."
        ]
      };
    }

    var diffAst = { type: "Binary", op: "-", left: ast.left, right: ast.right };
    var poly = extractPoly2(diffAst, varName, evalCtx);

    if (poly) {
      var c = Math.abs(poly[0]) < 1e-12 ? 0 : poly[0];
      var b = Math.abs(poly[1]) < 1e-12 ? 0 : poly[1];
      var a = Math.abs(poly[2]) < 1e-12 ? 0 : poly[2];

      if (a === 0 && b === 0) {
        if (c === 0) {
          return {
            kind: "identity",
            variable: varName,
            approximate: false,
            solutions: ["All real numbers"],
            steps: ["Moving all terms to one side simplifies to 0 = 0 (identity)."]
          };
        }
        return {
          kind: "none",
          variable: varName,
          approximate: false,
          solutions: [],
          steps: ["Moving all terms to one side yields " + formatNumber(c, fmtOpts) + " = 0, which has no solution."]
        };
      }

      if (a === 0) {
        var sol = -c / b;
        if (Object.is(sol, -0)) sol = 0;
        var solStr = formatNumber(sol, fmtOpts);
        return {
          kind: "linear",
          variable: varName,
          approximate: false,
          solutions: [solStr],
          numericRoots: [sol],
          diffAst: diffAst,
          steps: [
            "Rewrite in standard linear form: " + formatNumber(b, fmtOpts) + varName + (c >= 0 ? " + " : " - ") + formatNumber(Math.abs(c), fmtOpts) + " = 0",
            "Isolate " + varName + " term: " + formatNumber(b, fmtOpts) + varName + " = " + formatNumber(-c, fmtOpts),
            "Divide by " + formatNumber(b, fmtOpts) + ": " + varName + " = " + solStr
          ]
        };
      }

      // Quadratic: a x^2 + b x + c = 0
      var disc = b * b - 4 * a * c;
      if (Math.abs(disc) < 1e-12) disc = 0;
      var qSteps = [
        "Standard quadratic form: (" + formatNumber(a, fmtOpts) + ")" + varName + "^2 + (" + formatNumber(b, fmtOpts) + ")" + varName + " + (" + formatNumber(c, fmtOpts) + ") = 0",
        "Discriminant \u0394 = b\u00b2 \u2212 4ac = " + formatNumber(disc, fmtOpts)
      ];

      if (disc > 0) {
        var sqrtD = Math.sqrt(disc);
        var r1 = (-b - sqrtD) / (2 * a);
        var r2 = (-b + sqrtD) / (2 * a);
        if (r1 > r2) { var tmp = r1; r1 = r2; r2 = tmp; }
        qSteps.push("Apply quadratic formula: " + varName + " = (\u2212b \u00b1 \u221a\u0394) / (2a)");
        qSteps.push("Real roots: " + varName + "\u2081 = " + formatNumber(r1, fmtOpts) + ", " + varName + "\u2082 = " + formatNumber(r2, fmtOpts));
        return {
          kind: "quadratic",
          variable: varName,
          approximate: false,
          solutions: [formatNumber(r1, fmtOpts), formatNumber(r2, fmtOpts)],
          numericRoots: [r1, r2],
          diffAst: diffAst,
          steps: qSteps
        };
      } else if (disc === 0) {
        var r0 = -b / (2 * a);
        if (Object.is(r0, -0)) r0 = 0;
        qSteps.push("\u0394 = 0 gives one repeated real root: " + varName + " = \u2212b / (2a) = " + formatNumber(r0, fmtOpts));
        return {
          kind: "quadratic",
          variable: varName,
          approximate: false,
          solutions: [formatNumber(r0, fmtOpts)],
          numericRoots: [r0],
          diffAst: diffAst,
          steps: qSteps
        };
      } else {
        var realPart = -b / (2 * a);
        if (Object.is(realPart, -0)) realPart = 0;
        var imagPart = Math.sqrt(-disc) / Math.abs(2 * a);
        var reStr = realPart === 0 ? "" : formatNumber(realPart, fmtOpts);
        var imStr = imagPart === 1 ? "i" : formatNumber(imagPart, fmtOpts) + "i";
        var c1 = realPart === 0 ? imStr : reStr + " + " + imStr;
        var c2 = realPart === 0 ? "-" + imStr : reStr + " \u2212 " + imStr;
        qSteps.push("\u0394 < 0 gives two complex conjugate roots");
        qSteps.push(varName + "\u2081 = " + c1 + ", " + varName + "\u2082 = " + c2);
        return {
          kind: "quadratic-complex",
          variable: varName,
          approximate: false,
          solutions: [c1, c2],
          numericRoots: [],
          diffAst: diffAst,
          steps: qSteps
        };
      }
    }

    // Numeric root finding on f(x) = left - right
    function f(val) {
      var localVars = Object.assign({}, varsCopy);
      localVars[varName] = val;
      try {
        var res = evalAst(diffAst, {
          angleMode: evalCtx.angleMode,
          vars: localVars,
          funcs: evalCtx.funcs,
          ans: evalCtx.ans
        });
        return typeof res === "number" && isFinite(res) ? res : NaN;
      } catch (e) {
        return NaN;
      }
    }

    function refineBracket(lo, hi) {
      var flo = f(lo);
      var fhi = f(hi);
      if (!isFinite(flo) || !isFinite(fhi)) return null;
      if (Math.abs(flo) < 1e-12) return lo;
      if (Math.abs(fhi) < 1e-12) return hi;
      if (flo * fhi > 0) return null;

      for (var iter = 0; iter < 60; iter++) {
        var mid = 0.5 * (lo + hi);
        var fmid = f(mid);
        if (!isFinite(fmid)) return null;
        if (Math.abs(fmid) < 1e-12 || Math.abs(hi - lo) < 1e-12) {
          return mid;
        }
        if (flo * fmid <= 0) {
          hi = mid;
          fhi = fmid;
        } else {
          lo = mid;
          flo = fmid;
        }
      }
      return 0.5 * (lo + hi);
    }

    function refineNewton(x0) {
      var x = x0;
      for (var i = 0; i < 30; i++) {
        var fx = f(x);
        if (!isFinite(fx)) return null;
        if (Math.abs(fx) < 1e-11) return x;
        var h = 1e-6 * Math.max(1, Math.abs(x));
        var df = (f(x + h) - f(x - h)) / (2 * h);
        if (!isFinite(df) || Math.abs(df) < 1e-12) break;
        var next = x - fx / df;
        if (!isFinite(next) || Math.abs(next - x) > 20) break;
        x = next;
      }
      var finalF = f(x);
      return isFinite(finalF) && Math.abs(finalF) < 1e-6 ? x : null;
    }

    var samplePoints = [];
    var x;
    for (x = -100; x < -15; x += 0.5) samplePoints.push(Number(x.toFixed(4)));
    for (x = -15; x <= 15; x += 0.05) samplePoints.push(Number(x.toFixed(4)));
    for (x = 15.5; x <= 100; x += 0.5) samplePoints.push(Number(x.toFixed(4)));

    var roots = [];
    function addRoot(r) {
      if (r == null || !isFinite(r)) return;
      var check = f(r);
      if (!isFinite(check) || Math.abs(check) > 1e-4) return;
      if (Math.abs(r) < 1e-11) r = 0;
      for (var i = 0; i < roots.length; i++) {
        if (Math.abs(roots[i] - r) < 1e-4) return;
      }
      roots.push(r);
    }

    var prevX = samplePoints[0];
    var prevY = f(prevX);

    for (var idx = 1; idx < samplePoints.length; idx++) {
      var curX = samplePoints[idx];
      var curY = f(curX);

      if (isFinite(curY) && Math.abs(curY) < 1e-7) {
        addRoot(refineNewton(curX) || curX);
      }
      if (isFinite(prevY) && isFinite(curY) && prevY * curY < 0) {
        // Guard against vertical asymptotes like 1/x or tan(x)
        if (Math.abs(curY - prevY) < 200) {
          var root = refineBracket(prevX, curX);
          if (root != null) addRoot(root);
        }
      } else if (idx >= 2) {
        var p2X = samplePoints[idx - 2];
        var p2Y = f(p2X);
        if (isFinite(p2Y) && isFinite(prevY) && isFinite(curY) &&
            Math.abs(prevY) <= Math.abs(p2Y) && Math.abs(prevY) <= Math.abs(curY) && Math.abs(prevY) < 0.05) {
          addRoot(refineNewton(prevX));
        }
      }
      prevX = curX;
      prevY = curY;
    }

    roots.sort(function (u, v) { return u - v; });

    if (!roots.length) {
      return {
        kind: "numeric-none",
        variable: varName,
        approximate: true,
        solutions: [],
        diffAst: diffAst,
        steps: [
          "Scanned f(" + varName + ") = (left) \u2212 (right) across [-100, 100].",
          "No real roots were found in that range."
        ]
      };
    }

    var solStrings = roots.map(function (r) { return formatNumber(r, fmtOpts); });
    return {
      kind: "numeric",
      variable: varName,
      approximate: true,
      solutions: solStrings,
      numericRoots: roots,
      diffAst: diffAst,
      steps: [
        "Set f(" + varName + ") = (left) \u2212 (right) = 0",
        "Scanned [-100, 100] for sign changes and refined roots with bisection/Newton iteration.",
        "Found " + roots.length + " approximate real root(s): " + solStrings.join(", ")
      ]
    };
  }

  /* ---------- Unit Converter (12 categories) ---------- */
  var DEFAULT_CURRENCY_RATES = {
    USD: 1,
    EUR: 0.92,
    GBP: 0.79,
    JPY: 152.5,
    BDT: 119.5,
    INR: 84.4,
    CAD: 1.39,
    AUD: 1.53,
    CHF: 0.88,
    CNY: 7.24,
    KRW: 1390,
    SGD: 1.34,
    AED: 3.67,
    SAR: 3.75
  };

  var CURRENCY_NAMES = {
    USD: "US Dollar", EUR: "Euro", GBP: "British Pound", JPY: "Japanese Yen",
    BDT: "Bangladeshi Taka", INR: "Indian Rupee", CAD: "Canadian Dollar",
    AUD: "Australian Dollar", CHF: "Swiss Franc", CNY: "Chinese Yuan",
    KRW: "South Korean Won", SGD: "Singapore Dollar", AED: "UAE Dirham", SAR: "Saudi Riyal"
  };

  var UNIT_CATEGORIES = {
    currency: {
      label: "Currency",
      defaultFrom: "USD",
      defaultTo: "EUR",
      units: Object.keys(DEFAULT_CURRENCY_RATES).reduce(function (acc, code) {
        acc[code] = { name: CURRENCY_NAMES[code] || code, symbol: code, rate: DEFAULT_CURRENCY_RATES[code] };
        return acc;
      }, {})
    },
    length: {
      label: "Length",
      defaultFrom: "m",
      defaultTo: "ft",
      units: {
        m: { name: "Meter", symbol: "m", factor: 1 },
        km: { name: "Kilometer", symbol: "km", factor: 1000 },
        cm: { name: "Centimeter", symbol: "cm", factor: 0.01 },
        mm: { name: "Millimeter", symbol: "mm", factor: 0.001 },
        um: { name: "Micrometer", symbol: "\u00b5m", factor: 1e-6 },
        nm: { name: "Nanometer", symbol: "nm", factor: 1e-9 },
        mi: { name: "Mile", symbol: "mi", factor: 1609.344 },
        yd: { name: "Yard", symbol: "yd", factor: 0.9144 },
        ft: { name: "Foot", symbol: "ft", factor: 0.3048 },
        in: { name: "Inch", symbol: "in", factor: 0.0254 },
        nmi: { name: "Nautical Mile", symbol: "nmi", factor: 1852 }
      }
    },
    weight: {
      label: "Weight",
      defaultFrom: "kg",
      defaultTo: "lb",
      units: {
        kg: { name: "Kilogram", symbol: "kg", factor: 1 },
        g: { name: "Gram", symbol: "g", factor: 0.001 },
        mg: { name: "Milligram", symbol: "mg", factor: 1e-6 },
        t: { name: "Metric Ton", symbol: "t", factor: 1000 },
        lb: { name: "Pound", symbol: "lb", factor: 0.45359237 },
        oz: { name: "Ounce", symbol: "oz", factor: 0.028349523125 },
        st: { name: "Stone", symbol: "st", factor: 6.35029318 }
      }
    },
    temperature: {
      label: "Temperature",
      defaultFrom: "C",
      defaultTo: "F",
      units: {
        C: {
          name: "Celsius", symbol: "\u00b0C",
          toBase: function (v) { return v; },
          fromBase: function (v) { return v; }
        },
        F: {
          name: "Fahrenheit", symbol: "\u00b0F",
          toBase: function (v) { return (v - 32) * (5 / 9); },
          fromBase: function (v) { return v * (9 / 5) + 32; }
        },
        K: {
          name: "Kelvin", symbol: "K",
          toBase: function (v) { return v - 273.15; },
          fromBase: function (v) { return v + 273.15; }
        },
        R: {
          name: "Rankine", symbol: "\u00b0R",
          toBase: function (v) { return (v - 491.67) * (5 / 9); },
          fromBase: function (v) { return (v + 273.15) * (9 / 5); }
        }
      }
    },
    time: {
      label: "Time",
      defaultFrom: "h",
      defaultTo: "min",
      units: {
        s: { name: "Second", symbol: "s", factor: 1 },
        ms: { name: "Millisecond", symbol: "ms", factor: 0.001 },
        us: { name: "Microsecond", symbol: "\u00b5s", factor: 1e-6 },
        min: { name: "Minute", symbol: "min", factor: 60 },
        h: { name: "Hour", symbol: "h", factor: 3600 },
        d: { name: "Day", symbol: "d", factor: 86400 },
        wk: { name: "Week", symbol: "wk", factor: 604800 },
        mo: { name: "Month (30d)", symbol: "mo", factor: 2592000 },
        yr: { name: "Year (365d)", symbol: "yr", factor: 31536000 }
      }
    },
    area: {
      label: "Area",
      defaultFrom: "m2",
      defaultTo: "ft2",
      units: {
        m2: { name: "Square Meter", symbol: "m\u00b2", factor: 1 },
        km2: { name: "Square Kilometer", symbol: "km\u00b2", factor: 1e6 },
        cm2: { name: "Square Centimeter", symbol: "cm\u00b2", factor: 1e-4 },
        ha: { name: "Hectare", symbol: "ha", factor: 10000 },
        acre: { name: "Acre", symbol: "acre", factor: 4046.8564224 },
        ft2: { name: "Square Foot", symbol: "ft\u00b2", factor: 0.09290304 },
        in2: { name: "Square Inch", symbol: "in\u00b2", factor: 0.00064516 },
        yd2: { name: "Square Yard", symbol: "yd\u00b2", factor: 0.83612736 },
        mi2: { name: "Square Mile", symbol: "mi\u00b2", factor: 2589988.110336 }
      }
    },
    volume: {
      label: "Volume",
      defaultFrom: "L",
      defaultTo: "gal",
      units: {
        L: { name: "Liter", symbol: "L", factor: 1 },
        mL: { name: "Milliliter", symbol: "mL", factor: 0.001 },
        m3: { name: "Cubic Meter", symbol: "m\u00b3", factor: 1000 },
        cm3: { name: "Cubic Centimeter", symbol: "cm\u00b3", factor: 0.001 },
        gal: { name: "US Gallon", symbol: "gal", factor: 3.785411784 },
        qt: { name: "US Quart", symbol: "qt", factor: 0.946352946 },
        pt: { name: "US Pint", symbol: "pt", factor: 0.473176473 },
        cup: { name: "US Cup", symbol: "cup", factor: 0.2365882365 },
        floz: { name: "US Fluid Ounce", symbol: "fl oz", factor: 0.0295735295625 },
        tbsp: { name: "Tablespoon", symbol: "tbsp", factor: 0.01478676478125 },
        tsp: { name: "Teaspoon", symbol: "tsp", factor: 0.00492892159375 }
      }
    },
    speed: {
      label: "Speed",
      defaultFrom: "kmh",
      defaultTo: "mph",
      units: {
        ms: { name: "Meters / sec", symbol: "m/s", factor: 1 },
        kmh: { name: "Kilometers / hr", symbol: "km/h", factor: 1 / 3.6 },
        mph: { name: "Miles / hr", symbol: "mph", factor: 0.44704 },
        knot: { name: "Knot", symbol: "kn", factor: 0.5144444444 },
        fts: { name: "Feet / sec", symbol: "ft/s", factor: 0.3048 },
        mach: { name: "Mach (sea level)", symbol: "Ma", factor: 340.29 }
      }
    },
    data: {
      label: "Data",
      defaultFrom: "GB",
      defaultTo: "MB",
      units: {
        B: { name: "Byte", symbol: "B", factor: 1 },
        bit: { name: "Bit", symbol: "bit", factor: 0.125 },
        KB: { name: "Kilobyte (10\u00b3)", symbol: "KB", factor: 1000 },
        MB: { name: "Megabyte (10\u2076)", symbol: "MB", factor: 1e6 },
        GB: { name: "Gigabyte (10\u2079)", symbol: "GB", factor: 1e9 },
        TB: { name: "Terabyte (10\u00b9\u00b2)", symbol: "TB", factor: 1e12 },
        KiB: { name: "Kibibyte (2\u00b9\u2070)", symbol: "KiB", factor: 1024 },
        MiB: { name: "Mebibyte (2\u00b2\u2070)", symbol: "MiB", factor: 1048576 },
        GiB: { name: "Gibibyte (2\u00b3\u2070)", symbol: "GiB", factor: 1073741824 }
      }
    },
    energy: {
      label: "Energy",
      defaultFrom: "kJ",
      defaultTo: "kcal",
      units: {
        J: { name: "Joule", symbol: "J", factor: 1 },
        kJ: { name: "Kilojoule", symbol: "kJ", factor: 1000 },
        MJ: { name: "Megajoule", symbol: "MJ", factor: 1e6 },
        cal: { name: "Calorie", symbol: "cal", factor: 4.184 },
        kcal: { name: "Kilocalorie", symbol: "kcal", factor: 4184 },
        Wh: { name: "Watt-hour", symbol: "Wh", factor: 3600 },
        kWh: { name: "Kilowatt-hour", symbol: "kWh", factor: 3600000 },
        BTU: { name: "BTU", symbol: "BTU", factor: 1055.05585 },
        eV: { name: "Electronvolt", symbol: "eV", factor: 1.602176634e-19 }
      }
    },
    pressure: {
      label: "Pressure",
      defaultFrom: "atm",
      defaultTo: "psi",
      units: {
        Pa: { name: "Pascal", symbol: "Pa", factor: 1 },
        kPa: { name: "Kilopascal", symbol: "kPa", factor: 1000 },
        MPa: { name: "Megapascal", symbol: "MPa", factor: 1e6 },
        bar: { name: "Bar", symbol: "bar", factor: 100000 },
        atm: { name: "Atmosphere", symbol: "atm", factor: 101325 },
        psi: { name: "PSI", symbol: "psi", factor: 6894.757293 },
        mmHg: { name: "mmHg (Torr)", symbol: "mmHg", factor: 133.3223874 }
      }
    },
    angle: {
      label: "Angle",
      defaultFrom: "deg",
      defaultTo: "rad",
      units: {
        deg: { name: "Degree", symbol: "\u00b0", factor: Math.PI / 180 },
        rad: { name: "Radian", symbol: "rad", factor: 1 },
        grad: { name: "Gradian", symbol: "gon", factor: Math.PI / 200 },
        turn: { name: "Turn", symbol: "rev", factor: 2 * Math.PI },
        arcmin: { name: "Arcminute", symbol: "'", factor: Math.PI / 10800 },
        arcsec: { name: "Arcsecond", symbol: "\"", factor: Math.PI / 648000 }
      }
    }
  };

  function convertUnit(categoryKey, fromUnit, toUnit, value, customRates) {
    var cat = UNIT_CATEGORIES[categoryKey];
    if (!cat) throw new Error("Unknown category: " + categoryKey);
    if (typeof value !== "number" || !isFinite(value)) return NaN;

    if (categoryKey === "currency") {
      var rates = Object.assign({}, DEFAULT_CURRENCY_RATES, customRates || {});
      var rFrom = rates[fromUnit];
      var rTo = rates[toUnit];
      if (!rFrom || !rTo) throw new Error("Unsupported currency unit");
      return (value / rFrom) * rTo;
    }

    var uFrom = cat.units[fromUnit];
    var uTo = cat.units[toUnit];
    if (!uFrom || !uTo) throw new Error("Unsupported unit");

    if (typeof uFrom.toBase === "function") {
      return uTo.fromBase(uFrom.toBase(value));
    }
    return (value * uFrom.factor) / uTo.factor;
  }

  function convertAllUnits(categoryKey, fromUnit, value, customRates) {
    var cat = UNIT_CATEGORIES[categoryKey];
    if (!cat) return [];
    var keys = Object.keys(cat.units);
    if (categoryKey === "currency" && customRates) {
      keys = Object.keys(Object.assign({}, DEFAULT_CURRENCY_RATES, customRates)).filter(function (k) {
        return CURRENCY_NAMES[k] || DEFAULT_CURRENCY_RATES[k];
      });
    }
    return keys.map(function (k) {
      var info = cat.units[k] || { name: CURRENCY_NAMES[k] || k, symbol: k };
      var v = convertUnit(categoryKey, fromUnit, k, value, customRates);
      return {
        key: k,
        name: info.name,
        symbol: info.symbol,
        value: v,
        formatted: isFinite(v) ? formatNumber(v, { precision: 8, grouping: true }) : "\u2014"
      };
    });
  }

  return {
    setParser: setParser,
    parse: parse,
    tokenize: tokenize,
    friendlyError: friendlyError,
    formatNumber: formatNumber,
    evalAst: evalAst,
    evaluateWithSteps: evaluateWithSteps,
    solveEquation: solveEquation,
    UNIT_CATEGORIES: UNIT_CATEGORIES,
    DEFAULT_CURRENCY_RATES: DEFAULT_CURRENCY_RATES,
    convertUnit: convertUnit,
    convertAllUnits: convertAllUnits
  };
});
