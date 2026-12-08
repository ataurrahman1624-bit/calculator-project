"use strict";

var assert = require("assert");
var fs = require("fs");
var path = require("path");
var vm = require("vm");

// Load Jison-generated parser.js (compiled with -m js)
var parserSrc = fs.readFileSync(path.join(__dirname, "parser.js"), "utf8");
var sandbox = { console: console };
vm.runInNewContext(parserSrc + "\nthis.__exportedParser = parser;", sandbox);
var parser = sandbox.__exportedParser;

var engine = require(path.join(__dirname, "engine.js"));
engine.setParser(parser);

var passed = 0;
var failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    console.error("FAIL:", name, "->", err.message);
  }
}

function approxEqual(actual, expected, tol) {
  tol = tol || 1e-9;
  assert.ok(
    Math.abs(actual - expected) <= tol,
    "Expected " + expected + " +/- " + tol + ", got " + actual
  );
}

var baseCtx = { angleMode: "RAD", vars: {}, funcs: {}, ans: 10 };

// 1. Standard arithmetic, precedence, associativity, unary, mod, scientific notation
var numericCases = [
  ["2 + 3 * 4", 14],
  ["(2 + 3) * 4", 20],
  ["2 ^ 3 ^ 2", 512],
  ["-2 ^ 2", -4],
  ["(-2) ^ 2", 4],
  ["--5", 5],
  ["10 - 3 - 2", 5],
  ["24 / 3 / 2", 4],
  ["10 mod 3", 1],
  ["-1 mod 5", 4],
  ["1.5e-3 * 1000", 1.5],
  ["2e3 + 500", 2500],
  [".5 + 3.", 3.5],
  ["5!", 120],
  ["0!", 1],
  ["50%", 0.5],
  ["15% of 80", 12],
  ["200 + 10%", 220],
  ["200 - 10%", 180],
  ["200 + (10%)", 200.1],
  ["2pi", 2 * Math.PI],
  ["2(3 + 4)", 14],
  ["(1 + 2)(3 + 4)", 21],
  ["3cos(0)", 3],
  ["2e", 2 * Math.E],
  ["Ans * 2 + 5", 25],
  ["sin(pi / 6)", 0.5],
  ["cos(0)", 1],
  ["tan(pi / 4)", 1],
  ["asin(0.5)", Math.PI / 6],
  ["acos(0.5)", Math.PI / 3],
  ["atan(1)", Math.PI / 4],
  ["sinh(0)", 0],
  ["cosh(0)", 1],
  ["tanh(0)", 0],
  ["sqrt(144)", 12],
  ["cbrt(27)", 3],
  ["log(1000)", 3],
  ["log(8, 2)", 3],
  ["log2(32)", 5],
  ["ln(e^3)", 3],
  ["exp(0)", 1],
  ["abs(-42)", 42],
  ["floor(3.9)", 3],
  ["ceil(3.1)", 4],
  ["round(3.6)", 4],
  ["nCr(10, 3)", 120],
  ["nPr(5, 2)", 20],
  ["max(3, 9, 4)", 9],
  ["min(3, 9, 4)", 3],
  ["pow(2, 10)", 1024]
];

numericCases.forEach(function (pair) {
  check("expr: " + pair[0], function () {
    var res = engine.evaluateWithSteps(pair[0], baseCtx);
    approxEqual(res.value, pair[1], 1e-8);
  });
});

// 2. DEG mode
check("DEG mode sin(30)", function () {
  var res = engine.evaluateWithSteps("sin(30)", { angleMode: "DEG", vars: {}, funcs: {}, ans: 0 });
  approxEqual(res.value, 0.5, 1e-10);
});

check("DEG mode acos(0)", function () {
  var res = engine.evaluateWithSteps("acos(0)", { angleMode: "DEG", vars: {}, funcs: {}, ans: 0 });
  approxEqual(res.value, 90, 1e-10);
});

// 3. Variables & user-defined functions
check("Variables and user functions", function () {
  var ctx = { angleMode: "RAD", vars: {}, funcs: {}, ans: 0 };
  var r1 = engine.evaluateWithSteps("a = 5", ctx);
  assert.strictEqual(r1.kind, "AssignVar");
  assert.strictEqual(r1.name, "a");
  assert.strictEqual(r1.value, 5);
  ctx.vars[r1.name] = r1.value;

  var r2 = engine.evaluateWithSteps("2a + 3", ctx);
  assert.strictEqual(r2.value, 13);

  var r3 = engine.evaluateWithSteps("f(x) = x^2 + a", ctx);
  assert.strictEqual(r3.kind, "DefineFunc");
  ctx.funcs[r3.name] = { params: r3.params, source: r3.exprSource, ast: r3.exprAst };

  var r4 = engine.evaluateWithSteps("f(4)", ctx);
  assert.strictEqual(r4.value, 21);

  var r5 = engine.evaluateWithSteps("g(x, y) = sqrt(x^2 + y^2)", ctx);
  ctx.funcs[r5.name] = { params: r5.params, source: r5.exprSource, ast: r5.exprAst };
  var r6 = engine.evaluateWithSteps("g(3, 4)", ctx);
  assert.strictEqual(r6.value, 5);
});

// 4. Rand returns finite number in [0, 1)
check("rand() in [0, 1)", function () {
  var res = engine.evaluateWithSteps("rand()", baseCtx);
  assert.ok(res.value >= 0 && res.value < 1);
});

// 5. Explicit steps output check for "2+3*4"
check("Steps output for 2+3*4", function () {
  var res = engine.evaluateWithSteps("2+3*4", baseCtx);
  assert.strictEqual(res.value, 14);
  assert.strictEqual(res.formatted, "14");
  assert.strictEqual(res.startText, "2 + 3 \u00d7 4");
  assert.strictEqual(res.steps.length, 2);

  assert.strictEqual(res.steps[0].index, 1);
  assert.strictEqual(res.steps[0].operation, "3 \u00d7 4 = 12");
  assert.strictEqual(res.steps[0].exprText, "2 + 12");
  assert.ok(res.steps[0].exprParts.some(function (p) { return p.highlight && p.text === "12"; }));
  assert.ok(/multiplication/i.test(res.steps[0].reason));

  assert.strictEqual(res.steps[1].index, 2);
  assert.strictEqual(res.steps[1].operation, "2 + 12 = 14");
  assert.strictEqual(res.steps[1].exprText, "14");
  assert.ok(res.steps[1].exprParts.some(function (p) { return p.highlight && p.text === "14"; }));
});

// 6. Error cases & friendly parse messages
var errorCases = [
  ["1 / 0", /Division by zero/i],
  ["5 mod 0", /Modulo by zero/i],
  ["sqrt(-9)", /negative/i],
  ["log(0)", /positive/i],
  ["(-2)!", /non-negative integer/i],
  ["nCr(3, 5)", /exceed/i],
  ["(2 + 3", /Missing closing parenthesis/i],
  ["2 + 3)", /Unexpected closing parenthesis/i],
  ["2 + * 3", /Unexpected '\*' after '\+'/i],
  ["2 @ 3", /Unexpected character '@'/i],
  ["unknownVar + 1", /Undefined variable/i],
  ["unknownFn(2)", /Unknown function/i],
  ["2 3", /Unexpected/i],
  ["", /Enter an expression/i]
];

errorCases.forEach(function (pair) {
  check("error: " + (pair[0] || "<empty>"), function () {
    var threw = false;
    try {
      engine.evaluateWithSteps(pair[0], baseCtx);
    } catch (err) {
      threw = true;
      var friendly = engine.friendlyError(err, pair[0]).message;
      assert.ok(pair[1].test(friendly), "Expected error matching " + pair[1] + ", got: " + friendly);
    }
    assert.ok(threw, "Expected error to be thrown for: " + pair[0]);
  });
});

// 7. Solver tests
check("Solver linear: 2x + 3 = 11", function () {
  var s = engine.solveEquation("2x + 3 = 11", baseCtx);
  assert.strictEqual(s.kind, "linear");
  assert.strictEqual(s.approximate, false);
  assert.deepStrictEqual(s.solutions, ["4"]);
});

check("Solver quadratic real: x^2 - 5x + 6 = 0", function () {
  var s = engine.solveEquation("x^2 - 5x + 6 = 0", baseCtx);
  assert.strictEqual(s.kind, "quadratic");
  assert.strictEqual(s.approximate, false);
  assert.deepStrictEqual(s.solutions, ["2", "3"]);
});

check("Solver quadratic complex: x^2 + 2x + 5 = 0", function () {
  var s = engine.solveEquation("x^2 + 2x + 5 = 0", baseCtx);
  assert.strictEqual(s.kind, "quadratic-complex");
  assert.strictEqual(s.approximate, false);
  assert.strictEqual(s.solutions.length, 2);
  assert.ok(s.solutions[0].indexOf("2i") !== -1);
});

check("Solver numeric: cos(x) = x", function () {
  var s = engine.solveEquation("cos(x) = x", baseCtx);
  assert.strictEqual(s.kind, "numeric");
  assert.strictEqual(s.approximate, true);
  approxEqual(s.numericRoots[0], 0.7390851332, 1e-6);
});

check("Solver cubic numeric: x^3 - 6x^2 + 11x - 6 = 0", function () {
  var s = engine.solveEquation("x^3 - 6x^2 + 11x - 6 = 0", baseCtx);
  assert.strictEqual(s.kind, "numeric");
  assert.strictEqual(s.numericRoots.length, 3);
  approxEqual(s.numericRoots[0], 1, 1e-5);
  approxEqual(s.numericRoots[1], 2, 1e-5);
  approxEqual(s.numericRoots[2], 3, 1e-5);
});

check("Solver error: multiple unknowns", function () {
  assert.throws(function () {
    engine.solveEquation("x + y = 5", baseCtx);
  }, /Multiple unknowns/);
});

// 8. Unit converter tests
check("Converter temperature 100 C -> 212 F", function () {
  approxEqual(engine.convertUnit("temperature", "C", "F", 100), 212, 1e-9);
});

check("Converter length 1 mi -> 1609.344 m", function () {
  approxEqual(engine.convertUnit("length", "mi", "m", 1), 1609.344, 1e-9);
});

check("Converter currency USD -> EUR", function () {
  var out = engine.convertUnit("currency", "USD", "EUR", 100, { USD: 1, EUR: 0.9 });
  approxEqual(out, 90, 1e-9);
});

console.log("Tests passed:", passed, "| Failed:", failed);
if (failed > 0) process.exit(1);
