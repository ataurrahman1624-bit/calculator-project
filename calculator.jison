/* ============================================================================
 * calculator.jison
 * Lex (lexical rules) + Yacc (LALR(1) grammar) for Lexicalc.
 * Builds an AST so engine.js can evaluate expressions, emit step-by-step
 * reductions, plot graphs, solve equations, and bind variables/functions.
 *
 * Regenerate parser.js with:
 *   jison calculator.jison -o parser.js -m js
 * ============================================================================ */

/* ---------- LEX: tokenizer ---------- */
%lex
%options case-insensitive
%%

\s+                                   /* skip whitespace */

/* Numbers including decimals (.5, 3.) and scientific notation (1.5e-3, 2e10) */
([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?
                                      return 'NUMBER'

/* Assignment and equality operators */
":="                                  return 'ASSIGN'
"=="                                  return 'EQUALS'
"="                                   return (yy && yy.equationMode) ? 'EQUALS' : 'ASSIGN'

/* Built-in functions (longer names first before shorter prefixes) */
(asinh|acosh|atanh|sinh|cosh|tanh|asin|acos|atan|sin|cos|tan|sqrt|cbrt|log10|log2|log|ln|exp|abs|floor|ceil|round|ncr|npr|fact|max|min|pow)\b
                                      return 'FUNC'

/* Keywords & built-in constants */
"mod"\b                               return 'MOD'
"of"\b                                return 'OF'
"rand"\b                              return 'RAND'
"ans"\b                               return 'ANS'
"pi"\b                                return 'PI'
"\u03c0"                              return 'PI'
"e"\b                                 return 'E'

/* Unicode math symbols mapped to standard tokens */
"\u00d7"                              return '*'
"\u00f7"                              return '/'
"\u2212"                              return '-'
"\u221a"                              yytext = 'sqrt'; return 'FUNC'
"\u221b"                              yytext = 'cbrt'; return 'FUNC'

/* User identifiers (variables and user-defined functions) */
[a-zA-Z_][a-zA-Z0-9_]*                return 'IDENTIFIER'

/* Single-character operators and delimiters */
","                                   return 'COMMA'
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

/* ---------- YACC: operator precedence (lowest -> highest) ----------
 * 1. '+' '-'              left-associative addition and subtraction
 * 2. '*' '/' MOD OF       left-associative multiplication, division, modulo, percent-of
 * 3. UMINUS UPLUS         unary sign (lower than '^' so -2^2 = -(2^2) = -4)
 * 4. '^'                  right-associative exponentiation (2^3^2 = 2^(3^2) = 512)
 * 5. '!' '%'              postfix factorial and percentage
 * ------------------------------------------------------------------- */
%left '+' '-'
%left '*' '/' MOD OF
%right UMINUS UPLUS
%right '^'
%left '!' '%'

%start program

%%

program
    : stmt EOF
        { return $1; }
    ;

stmt
    : expr ASSIGN expr
        {
          if ($1.type === 'Var') {
            $$ = { type: 'AssignVar', name: $1.name, expr: $3, pos: @1 };
          } else if ($1.type === 'Call' && $1.isIdentCall && $1.args.length > 0 && $1.args.every(function (a) { return a.type === 'Var'; })) {
            $$ = {
              type: 'DefineFunc',
              name: $1.name,
              params: $1.args.map(function (a) { return a.name; }),
              expr: $3,
              pos: @1
            };
          } else {
            $$ = { type: 'InvalidAssign', left: $1, right: $3, pos: @2 };
          }
        }
    | expr EQUALS expr
        { $$ = { type: 'Equation', left: $1, right: $3, pos: @2 }; }
    | expr
        { $$ = $1; }
    ;

arg_list
    : expr
        { $$ = [$1]; }
    | arg_list COMMA expr
        { $$ = $1.concat([$3]); }
    ;

expr
    : expr '+' expr
        { $$ = { type: 'Binary', op: '+', left: $1, right: $3, pos: @2 }; }
    | expr '-' expr
        { $$ = { type: 'Binary', op: '-', left: $1, right: $3, pos: @2 }; }
    | expr '*' expr
        { $$ = { type: 'Binary', op: '*', left: $1, right: $3, pos: @2 }; }
    | expr '/' expr
        { $$ = { type: 'Binary', op: '/', left: $1, right: $3, pos: @2 }; }
    | expr MOD expr
        { $$ = { type: 'Binary', op: 'mod', left: $1, right: $3, pos: @2 }; }
    | expr OF expr
        { $$ = { type: 'PercentOf', left: $1, right: $3, pos: @2 }; }
    | expr '^' expr
        { $$ = { type: 'Binary', op: '^', left: $1, right: $3, pos: @2 }; }
    | expr '!'
        { $$ = { type: 'Postfix', op: '!', expr: $1, pos: @2 }; }
    | expr '%'
        { $$ = { type: 'Postfix', op: '%', expr: $1, pos: @2 }; }
    | '-' expr %prec UMINUS
        { $$ = { type: 'Unary', op: '-', expr: $2, pos: @1 }; }
    | '+' expr %prec UPLUS
        { $$ = { type: 'Unary', op: '+', expr: $2, pos: @1 }; }
    | '(' expr ')'
        { $$ = { type: 'Paren', expr: $2, pos: @1 }; }
    | FUNC '(' arg_list ')'
        { $$ = { type: 'Call', name: $1.toLowerCase(), args: $3, pos: @1 }; }
    | FUNC '(' ')'
        { $$ = { type: 'Call', name: $1.toLowerCase(), args: [], pos: @1 }; }
    | RAND '(' arg_list ')'
        { $$ = { type: 'Call', name: 'rand', args: $3, pos: @1 }; }
    | RAND '(' ')'
        { $$ = { type: 'Call', name: 'rand', args: [], pos: @1 }; }
    | RAND
        { $$ = { type: 'Call', name: 'rand', args: [], pos: @1 }; }
    | IDENTIFIER '(' arg_list ')'
        { $$ = { type: 'Call', name: $1, args: $3, pos: @1, isIdentCall: true }; }
    | IDENTIFIER '(' ')'
        { $$ = { type: 'Call', name: $1, args: [], pos: @1, isIdentCall: true }; }
    | NUMBER
        { $$ = { type: 'Number', value: parseFloat($1), raw: $1, pos: @1 }; }
    | PI
        { $$ = { type: 'Const', name: 'pi', pos: @1 }; }
    | E
        { $$ = { type: 'Const', name: 'e', pos: @1 }; }
    | ANS
        { $$ = { type: 'Const', name: 'ans', pos: @1 }; }
    | IDENTIFIER
        { $$ = { type: 'Var', name: $1, pos: @1 }; }
    ;
