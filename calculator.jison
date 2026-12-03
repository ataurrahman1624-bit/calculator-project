/* ==========================================================
 * calculator.jison
 * Lex (lexical rules) + Yacc (grammar rules) for a calculator.
 * Jison is the JavaScript port of Lex/Flex and Yacc/Bison.
 * Build:  npx jison calculator.jison -o parser.js -m js
 * ========================================================== */

/* ---------- LEX: tokenizer ---------- */
%lex
%options case-insensitive
%%

\s+                                   /* skip whitespace */
([0-9]+(\.[0-9]*)?|\.[0-9]+)          return 'NUMBER'
(sin|cos|tan|asin|acos|atan|sqrt|cbrt|log|ln|exp|abs|floor|ceil|round)\b
                                      return 'FUNC'
"pi"                                  return 'PI'
"e"                                   return 'E'
"*"                                   return '*'
"/"                                   return '/'
"-"                                   return '-'
"+"                                   return '+'
"^"                                   return '^'
"!"                                   return '!'
"%"                                   return '%'
"("                                   return '('
")"                                   return ')'
<<EOF>>                               return 'EOF'
.                                     return 'INVALID'

/lex

/* ---------- YACC: operator precedence (low -> high) ---------- */
%left '+' '-'
%left '*' '/'
%left UMINUS
%right '^'
%left '!' '%'

%start expressions

%%

expressions
    : e EOF
        { return $1; }
    ;

e
    : e '+' e            { $$ = $1 + $3; }
    | e '-' e            { $$ = $1 - $3; }
    | e '*' e            { $$ = $1 * $3; }
    | e '/' e            { $$ = yy.calc.divide($1, $3); }
    | e '^' e            { $$ = Math.pow($1, $3); }
    | e '!'              { $$ = yy.calc.factorial($1); }
    | e '%'              { $$ = $1 / 100; }
    | '-' e %prec UMINUS { $$ = -$2; }
    | '+' e %prec UMINUS { $$ = +$2; }
    | '(' e ')'          { $$ = $2; }
    | FUNC '(' e ')'     { $$ = yy.calc.func($1, $3); }
    | NUMBER             { $$ = parseFloat(yytext); }
    | PI                 { $$ = Math.PI; }
    | E                  { $$ = Math.E; }
    ;
