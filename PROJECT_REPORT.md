# Lexicalc — Project Report & Technical Architecture

> [!NOTE]
> **Lexicalc** ("The calculator that shows its work") is a zero-framework, local-first scientific calculator, function grapher, equation solver, and 12-category unit converter built with plain HTML, CSS, JavaScript, and a **Lex & Yacc (Jison LALR(1))** compiler core.

---

## 1. Executive Summary

Unlike typical web calculators that evaluate expressions using `eval()`, `new Function()`, or ad-hoc string parsing, **Lexicalc** routes every expression across the **Calculator**, **Graph**, **Solver**, and **Variables** features through a formal compiler front-end generated from [calculator.jison](calculator.jison) into [parser.js](parser.js):

1. **Lexical Analysis (Lex)** tokenizes raw input (numbers, scientific notation, Unicode operators, constants, functions, user identifiers, assignment/equality operators).
2. **Token Pre-Pass** inserts synthetic `*` tokens for implicit multiplication (`2pi`, `2(3+4)`, `(1+2)(3+4)`, `3cos(0)`, `5x`) without introducing grammar conflicts.
3. **Syntax Analysis (Yacc LALR(1))** builds a typed **Abstract Syntax Tree (AST)** respecting mathematical operator precedence and associativity.
4. **AST Engine** in [engine.js](engine.js) executes the AST either directly (for fast graph sampling and numeric root-finding) or via a **precedence-ordered step-by-step reducer** that highlights each computed sub-expression and explains why it ran next.

---

## 2. System Architecture & Module Breakdown

```mermaid
flowchart LR
  UI["ui.js & index.html (DOM & Events)"] --> Engine["engine.js (AST, Steps, Solver, Units)"]
  UI --> Graph["graph.js (HTML5 Canvas Plotter)"]
  UI --> Storage["storage.js (localStorage Persistence)"]
  Graph --> Engine
  Engine --> Parser["parser.js (Jison Lex + Yacc LALR-1)"]
  Jison["calculator.jison (Grammar Source)"] -. "jison -o parser.js -m js" .-> Parser
  App["app.js (Bootstrap)"] --> UI
```

| File | Role | Key Responsibilities |
|------|------|----------------------|
| [calculator.jison](calculator.jison) | Grammar definition | Lex regex rules (`%lex`), precedence declarations, Yacc productions constructing AST nodes |
| [parser.js](parser.js) | Generated LALR(1) parser | Compiled state tables, lexer, `parse()` and location tracking (`@1`, `@2`) |
| [engine.js](engine.js) | Pure math & compiler core | Implicit multiplication wrapper, friendly error mapper, `evalAst`, `evaluateWithSteps`, `solveEquation`, `convertUnit` (zero DOM dependency) |
| [graph.js](graph.js) | Interactive Canvas plotter | High-DPI rendering, drag/wheel/pinch pan & zoom, hover readout, discontinuity detection |
| [storage.js](storage.js) | Persistence layer | Safe `try/catch` `localStorage` state for settings, history, variables, user functions, memory, graph curves, and currency cache |
| [ui.js](ui.js) | UI controller | Segmented tabs, side drawer (`Steps \| History \| Variables`), keypads (`2nd` mode, memory), keyboard shortcuts, modals |
| [index.html](index.html) | Semantic markup | Header, tablist/tabpanel ARIA roles, keypads, Graph/Solver/Convert panels, Shortcuts/Settings/About `<dialog>`s |
| [style.css](style.css) | Design system | Dark/Light/System tokens, 8px spacing grid, orange accent palette, responsive breakpoints (`900px` and `640px`), `prefers-reduced-motion` |
| [app.js](app.js) | Entry point | Binds `window.parser` into `LexicalcEngine` and starts `LexicalcUI` |
| [test.js](test.js) | Automated tests | Zero-dependency Node test suite verifying 79 cases across arithmetic, steps, errors, solver, variables, and conversions |

---

## 3. Lex & Yacc Compiler Pipeline

### 3.1 Lexical Rules (`%lex`)

Defined in [calculator.jison](calculator.jison#L12-L63):

- **Whitespace**: `\s+` is skipped.
- **Numbers (`NUMBER`)**: Supports integers, leading/trailing decimals (`.5`, `3.`), and scientific notation (`1.5e-3`, `2e10`) via `([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?`.
- **Context-Aware `=`**:
  - `:=` always emits `ASSIGN`.
  - `==` always emits `EQUALS`.
  - `=` emits `EQUALS` when `yy.equationMode` is `true` (Solver tab) and `ASSIGN` when `false` (Calculator/Variables), allowing `a = 5` and `x^2 - 5x + 6 = 0` to share one conflict-free grammar.
- **Built-in Functions (`FUNC`)**: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`, `sqrt`, `cbrt`, `log`, `log10`, `log2`, `ln`, `exp`, `abs`, `floor`, `ceil`, `round`, `nCr`, `nPr`, `fact`, `max`, `min`, `pow` (with longer names ordered before prefixes and `\b` boundaries so identifiers like `e1` or `pi2` are not mis-tokenized).
- **Constants & Keywords**: `pi` / `π` (`PI`), `e` (`E`), `ans` (`ANS`), `rand` (`RAND`), `mod` (`MOD`), `of` (`OF`).
- **Unicode Normalization**: `×`, `÷`, `−`, `√`, `∛` map directly to `*`, `/`, `-`, `sqrt`, and `cbrt`.
- **Identifiers & Delimiters**: `[a-zA-Z_][a-zA-Z0-9_]*` (`IDENTIFIER`), `,` (`COMMA`), and arithmetic punctuation.

### 3.2 Implicit Multiplication Token Pre-Pass

Rather than adding ambiguous `expr expr` rules to Yacc (which cause shift/reduce conflicts with unary `+`/`-` and parentheses), `installImplicitMultiplication` in [engine.js](engine.js#L40-L131) wraps `parser.lexer.lex()`:

- Tracks `prevName` and `lexDepth` (a depth guard ensures recursive `this.lex()` calls made by Jison when skipping whitespace do not double-process the same token).
- Buffers the next token and inserts a synthetic `'*'` token whenever `prevName` is in `{NUMBER, PI, E, ANS, RAND, IDENTIFIER, ')', '!', '%'}` and the next token is in `{NUMBER, PI, E, ANS, RAND, IDENTIFIER, FUNC, '('}`, **except**:
  - `NUMBER` followed by `NUMBER` (e.g. `2 3` remains a syntax error)
  - `IDENTIFIER` followed by `'('` (so `f(x)` parses as a `Call` node; if `f` is later found to be a variable rather than a function at evaluation time, `evalAst` treats single-argument `f(arg)` as `f * arg`)
  - `RAND` followed by `'('` (so `rand()` parses as a zero-argument call)

### 3.3 Operator Precedence & Grammar Productions

Defined in [calculator.jison](calculator.jison#L74-L162), ordered lowest to highest:

| Precedence Tier | Operators / Tokens | Associativity | Notes |
|-----------------|--------------------|---------------|-------|
| 1 (lowest) | `+`, `-` | Left | `10 - 3 - 2 = 5` |
| 2 | `*`, `/`, `MOD`, `OF` | Left | `15% of 80` and `10 mod 3` |
| 3 | `UMINUS`, `UPLUS` | Right | Lower than `^` so `-2^2 = -(2^2) = -4` |
| 4 | `^` | Right | `2^3^2 = 2^(3^2) = 512` |
| 5 (highest) | `!`, `%` | Left (postfix) | `5! = 120`, `50% = 0.5` |

Top-level `stmt` reduces `expr ASSIGN expr` into `AssignVar` (when left side is a `Var`), `DefineFunc` (when left side is `ident(param1, ...)`), or `InvalidAssign` (for expressions like `2 + 3 = 5` outside the Solver), completely avoiding LALR(1) reduce/reduce conflicts between variable expressions and parameter lists.

### 3.4 Friendly Parse Errors

`friendlyError` in [engine.js](engine.js#L231-L319) inspects Jison's `err.hash` and the recorded lookahead token location (`p._lastLexLoc`) to produce actionable messages without clearing the user's input:

- Unclosed `(` or premature `EOF` → `"Missing closing parenthesis ')'"`
- Stray `)` → `"Unexpected closing parenthesis ')'"`
- Adjacent binary operators (e.g., `2 + * 3`) → `"Unexpected '*' after '+'"`
- Invalid characters (`2 @ 3`) → `"Unexpected character '@'"`
- Highlights the offending token slice inline in `#calcError` via `<mark class="error-mark">`.

---

## 4. AST Evaluation & Step-by-Step Reduction Engine

```mermaid
sequenceDiagram
  participant User
  participant UI as ui.js
  participant Engine as engine.js
  participant Parser as parser.js (Jison)

  User->>UI: Types "2 + 3 * 4"
  UI->>Engine: evaluateWithSteps("2 + 3 * 4", ctx)
  Engine->>Parser: parse("2 + 3 * 4")
  Parser-->>Engine: AST Binary('+', 2, Binary('*', 3, 4))
  Engine->>Engine: findNextReduction() -> 3 * 4 (Tier 1 > Tier 0)
  Engine->>Engine: Replace 3 * 4 with Number(12, stepId=1)
  Engine->>Engine: findNextReduction() -> 2 + 12
  Engine->>Engine: Replace 2 + 12 with Number(14, stepId=2)
  Engine-->>UI: { startText, steps[1..2], formatted: "14" }
  UI-->>User: Renders START, orange-chipped Steps, and ANSWER
```

In `evaluateWithSteps` ([engine.js](engine.js#L895-L1048)), the AST is cloned and reduced one operation at a time by `findNextReduction` ([engine.js](engine.js#L800-L893)):

1. **Candidate Selection**: Walks the AST tracking `parenDepth` and collects all nodes whose children are already reduced `Number` literals (plus `Const` / `Var` leaves ready for substitution).
2. **Priority Ordering**:
   - Highest `parenDepth` first (expressions inside parentheses reduce before outer terms, and reducing the last node inside `Paren` unwraps the parentheses cleanly in one step).
   - Within equal depth, sorted by precedence tier: `Paren unwrap` (8) → `Const/Var substitution` (7) → `PercentOf / Base-Percent` (6) → `Postfix (!, %)` (5) → `Call (functions)` (4) → `Power (^)` (3, rightmost first) → `Unary (-, +)` (2) → `Mul/Div/Mod` (1) → `Add/Sub` (0).
   - Left-to-right tie-breaking (`a.order - b.order`) for left-associative operators.
3. **Percentage Semantics**:
   - `15% of 80` (`PercentOf`) evaluates `(15 / 100) * 80 = 12`.
   - `200 + 10%` (unparenthesized trailing `%` on `+` or `-`) first computes `10% of 200 = 20`, then adds/subtracts `200 + 20 = 220`. Parenthesized `200 + (10%)` evaluates `10% = 0.1` → `200.1`.
4. **Output**: Each step receives a unique `stepId`, so `renderAstParts` emits structured segments marking the newly computed number with `highlight: true` (rendered as an orange `.step-chip` in the Steps panel), paired with an operation equation (`3 × 4 = 12`) and a plain-English explanation.

---

## 5. Feature Modules

### 5.1 Function Grapher ([graph.js](graph.js))
- **AST Compilation**: Each curve `y = f(x)` is parsed once via `engine.parse()` whenever edited (debounced by `100ms` in `ui.js`) and evaluated per screen column using `engine.evalAst()` with `x` bound in a local variable map.
- **Interaction**: Supports pointer drag panning, wheel zoom anchored at cursor position, two-finger touch pinch zoom, `Zoom +` / `Zoom −` / `Fit` buttons, and hover/touch crosshair snapping to the nearest curve with an `"x = ..., y = ..."` tooltip.
- **Discontinuity Handling**: Detects sign-flipping asymptotic jumps (such as `tan(x)` and `1/x`) and breaks the canvas path with `moveTo` instead of drawing vertical artifacts.
- **Theme & DPI Awareness**: Reads CSS custom properties (`--graph-bg`, `--graph-grid`, `--graph-axis`, `--graph-label`), scales for `devicePixelRatio`, and redraws automatically on `ResizeObserver` and theme/angle changes.

### 5.2 Equation Solver ([engine.js](engine.js#L1138-L1410))
- Parses equations with `equationMode: true`, enforces a single unknown variable (respecting any already-defined variables as constants), and forms $f(x) = \text{left} - \text{right}$.
- **Exact Symbolic Polynomial Path (`extractPoly2`)**: Reduces expressions up to degree 2 into $[c_0, c_1, c_2]$:
  - **Linear**: Isolates $x = -c_0 / c_1$ and emits step-by-step working; handles identities ($0 = 0$) and contradictions ($c_0 = 0$).
  - **Quadratic**: Computes discriminant $\Delta = b^2 - 4ac$ and emits exact real roots ($\Delta \ge 0$) or complex conjugate roots ($\Delta < 0$, e.g., $x^2 + 2x + 5 = 0 \to -1 \pm 2i$).
- **Numeric Path**: For higher-degree polynomials (`x^3 - 6x^2 + 11x - 6 = 0`) and transcendental equations (`cos(x) = x`, `2^x = 16`), scans $[-100, 100]$ with higher density near $[-15, 15]$, filters asymptotic sign flips, refines brackets via bisection and Newton-Raphson iteration, deduplicates roots, and labels results **Approximate (numeric)**.
- Includes a **"Plot f(x) in Graph"** action that sends `left - right` to the Graph tab and frames the discovered roots.

### 5.3 Unit & Currency Converter ([engine.js](engine.js#L1412-L1694))
- Covers **12 categories**: Currency, Length, Weight, Temperature (affine `toBase`/`fromBase` for °C, °F, K, °R), Time, Area, Volume, Speed, Data (SI & IEC binary units), Energy, Pressure, and Angle.
- Supports two-way live editing (`From` ↔ `To`), unit swapping (`⇄`), and an **All units** grid where clicking any card copies the formatted value.
- **Currency Offline Resilience**: When the Currency category is active, `ui.js` loads cached rates from `localStorage`, refreshes from `https://open.er-api.com/v6/latest/USD` if older than 1 hour, timestamps the cache, and falls back gracefully to cached rates or bundled `DEFAULT_CURRENCY_RATES` if offline.

### 5.4 Persistence, Shortcuts & Accessibility ([storage.js](storage.js), [ui.js](ui.js), [style.css](style.css))
- **History & Variables**: Persists up to 60 history entries (reuse, copy, delete, clear, `↑`/`↓` browsing), scalar variables (`a = 5`), and user functions (`f(x) = x^2`) with inline editing and one-click Graph plotting.
- **Keyboard & UX**: Full direct typing, `Enter` to evaluate, `Esc` to clear/close modals, `Ctrl+Z` / `Ctrl+Y` expression undo/redo stack, `Ctrl+C` result copy, `?` shortcuts modal, `1`–`4` / `Alt+1`–`4` tab switching, rotating empty-state placeholder hints, optional Web Audio + `navigator.vibrate` key feedback, and toast notifications.
- **Responsive & Accessible**: 2-column desktop workspace (`2fr` / `1fr`) stacking below `900px` with a collapsible side drawer, mobile `Scientific functions` toggle below `640px`, `44px+` touch targets, `aria-live="polite"` result and step regions, `tablist`/`tab`/`tabpanel` semantics, WCAG AA contrast in dark and light themes, and `prefers-reduced-motion` support.

---

## 6. Verification & Test Results

### 6.1 Automated Node Test Suite ([test.js](test.js))
Executed `node test.js` after the final code edit:
- **Result**: **79 passed, 0 failed**.
- **Coverage**:
  - 51 numeric expressions (operator precedence, associativity, unary signs, `mod`, scientific notation, `!`, `%`, `15% of 80`, `200 + 10%`, `200 + (10%)`, implicit multiplication, `Ans`, trig, hyperbolic, logs, roots, `nCr`, `nPr`, `max`/`min`/`pow`).
  - `DEG` vs `RAD` trigonometric evaluations and `rand()` bounds.
  - Variable assignment (`a = 5`), user-defined functions (`f(x) = x^2 + a`, `g(x, y) = sqrt(x^2 + y^2)`).
  - Exact step-by-step verification for `"2+3*4"` (`START`: `2 + 3 × 4`, Step 1: `3 × 4 = 12` → `2 + [12]`, Step 2: `2 + 12 = 14` → `[14]`, final value `14`).
  - 14 error-handling & friendly-message assertions (`1/0`, `5 mod 0`, `sqrt(-9)`, `log(0)`, `(-2)!`, `nCr(3, 5)`, `(2 + 3`, `2 + 3)`, `2 + * 3`, `2 @ 3`, `unknownVar + 1`, `unknownFn(2)`, `2 3`, empty input).
  - Linear, quadratic (real & complex), cubic, transcendental (`cos(x) = x`), and invalid multi-variable Solver cases, plus unit conversions.

### 6.2 Headless Browser Visual Verification
Verified in headless Microsoft Edge via Chrome DevTools Protocol across all four tabs (`Calculator`, `Graph`, `Solver`, `Convert`) in both **Dark** and **Light** themes at `1366×768` (desktop) and `390×844` (mobile):
- **Console errors**: `0`
- **Uncaught page exceptions**: `0`
- **Horizontal overflow (`scrollWidth > innerWidth`)**: `false` on both desktop and mobile
- **Visual fixes caught & resolved during inspection**: Added global `[hidden] { display: none !important; }` in [style.css](style.css) so flex containers like `#currencyStatusBar` hide properly outside Currency mode, and constrained mobile `.segmented-tabs` to a single 4-column row and `.convert-row` inputs/selects to prevent edge clipping on narrow viewports.
