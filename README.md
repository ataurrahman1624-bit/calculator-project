# Lex & Yacc Calculator

A calculator whose lexer and parser are generated from a grammar file with
[Jison](https://github.com/zaach/jison), the JavaScript port of Lex/Flex and Yacc/Bison.

## Files

| File | Role |
|------|------|
| `calculator.jison` | **Lex** rules (tokens) + **Yacc** grammar (precedence, productions, actions) |
| `parser.js` | Generated from the grammar - do not edit by hand |
| `app.js` | Semantic helpers (functions, factorial, DEG/RAD) and UI wiring |
| `index.html` / `style.css` | Interface |

## Run

Open `index.html` in a browser. No server or build step is needed.

## Regenerate the parser after editing the grammar

```bash
npm install -g jison
jison calculator.jison -o parser.js -m js
```

## Supported syntax

- Operators: `+  -  *  /  ^` (right-associative), unary `-`/`+`, postfix `!` and `%`
- Parentheses, decimals (`.5`, `3.`)
- Constants: `pi`, `e`
- Functions: `sin cos tan asin acos atan log ln exp sqrt cbrt abs floor ceil round`
- `Ans` recalls the last result; the RAD/DEG chip switches the trig mode
- Operator precedence (low to high): `+ -`, `* /`, unary minus, `^`, `! %`
