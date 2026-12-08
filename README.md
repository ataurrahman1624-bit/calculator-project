# Lexicalc — The Calculator That Shows Its Work

Lexicalc is a dark, modern, orange-accent scientific calculator, function grapher, equation solver, and unit converter built with plain HTML, CSS, and JavaScript, powered at its core by **Lex & Yacc** via [Jison](https://github.com/zaach/jison).

Every expression entered in **Calculator**, **Graph**, **Solver**, and **Variables** passes through the Jison-generated LALR(1) lexer and parser (`parser.js`), which builds an Abstract Syntax Tree (AST) evaluated without `eval()` or `new Function()`.

## Architecture

| File | Responsibility |
|------|----------------|
| `calculator.jison` | Lex rules (tokens, Unicode operators, `NUMBER`, `FUNC`, `IDENTIFIER`, `ASSIGN`, `EQUALS`, `COMMA`, `MOD`, `OF`, `RAND`, `ANS`) and Yacc LALR(1) grammar producing AST nodes |
| `parser.js` | Generated parser from `calculator.jison` (`jison calculator.jison -o parser.js -m js`) — do not edit by hand |
| `engine.js` | Pure math & compiler engine: implicit-multiplication token pre-pass, friendly parse errors with source position, AST evaluator, precedence-ordered step-by-step trace generator, linear/quadratic/numeric equation solver, and 12-category unit converter |
| `graph.js` | High-DPI HTML5 Canvas plotter for `y = f(x)` ASTs with drag-to-pan, wheel & pinch zoom, hover/touch value readout, discontinuity handling, and theme-aware redraws |
| `storage.js` | `localStorage` persistence (wrapped in `try/catch`) for settings, history, variables, user functions, memory, graph functions, and cached currency exchange rates |
| `ui.js` | DOM wiring for all four workspace tabs, the Steps/History/Variables side panel, keypad, keyboard shortcuts, and Settings/Shortcuts/About modals |
| `app.js` | Entry bootstrap connecting `parser`, `LexicalcEngine`, `LexicalcStorage`, `LexicalcGraph`, and `LexicalcUI` |
| `index.html` / `style.css` | Semantic markup, responsive layout (desktop 2-column & 360px mobile), Dark/Light/System themes, and WCAG AA contrast styling |
| `test.js` | Zero-dependency Node test suite verifying 79 expression, step-trace, error, solver, variable, and conversion assertions |

## Regenerating the Parser

Whenever you modify `calculator.jison`, regenerate `parser.js` with:

```bash
jison calculator.jison -o parser.js -m js
```

If `jison` is not installed globally:

```bash
npm install -g jison
```

## Grammar & Precedence

### Lexical Tokens
- **Numbers**: integers, decimals (`.5`, `3.`), and scientific notation (`1.5e-3`, `2e10`)
- **Constants & Keywords**: `pi` / `π`, `e`, `ans`, `rand`, `mod`, `of`
- **Functions (`FUNC`)**: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`, `sqrt` (`√`), `cbrt` (`∛`), `log` (`log(x)` or `log(x, base)`), `log10`, `log2`, `ln`, `exp`, `abs`, `floor`, `ceil`, `round`, `nCr`, `nPr`, `fact`, `max`, `min`, `pow`
- **Identifiers & Delimiters**: `[a-zA-Z_][a-zA-Z0-9_]*`, `,` (`COMMA`), `:=` / `=` (`ASSIGN`), `==` / `=` in solver mode (`EQUALS`)
- **Implicit Multiplication**: `engine.js` wraps `parser.lexer` with a token pre-pass that inserts `*` for forms like `2pi`, `2(3+4)`, `(1+2)(3+4)`, `3sin(x)`, and `5x` without adding grammar conflicts.

### Operator Precedence (lowest to highest)
1. `+`, `-` (left-associative)
2. `*`, `/`, `mod`, `of` (left-associative)
3. Unary `-`, `+` (`UMINUS`, `UPLUS` — lower than `^` so `-2^2 = -(2^2) = -4`)
4. `^` (right-associative, so `2^3^2 = 512`)
5. `!`, `%` (postfix factorial and percentage)

### Top-Level Statements
```text
program    : stmt EOF
stmt       : expr ASSIGN expr     /* variable assignment (a = 5) or function definition (f(x) = x^2) */
           | expr EQUALS expr     /* equation for Solver (x^2 - 5x + 6 = 0) */
           | expr                 /* arithmetic/scientific expression */
```

## Running Tests

```bash
node test.js
```

Open `index.html` directly in any modern browser to run Lexicalc locally with zero build steps.
