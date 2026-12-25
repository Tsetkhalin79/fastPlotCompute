use super::*;
const FUN: &[&str] = &[
    "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "sqrt", "cbrt", "exp",
    "ln", "log2", "log10", "abs", "sign", "round", "floor", "ceil", "trunc", "atan2", "pow", "min",
    "max", "clamp", "if",
];
pub(crate) fn name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .enumerate()
            .all(|(i, c)| c == b'_' || c.is_ascii_alphabetic() || i > 0 && c.is_ascii_digit())
        && !FUN.contains(&s)
        && !matches!(
            s,
            "true"
                | "false"
                | "pi"
                | "e"
                | "not"
                | "and"
                | "or"
                | "constructor"
                | "prototype"
                | "__proto__"
        )
}
#[derive(Clone, Copy)]
struct Token<'a>(&'a str, usize);
impl Token<'_> {
    fn err(self, c: &str) -> V {
        let mut v = error(c);
        v["start"] = self.1.into();
        v["end"] = (self.1 + self.0.len()).into();
        v
    }
}
fn lex(s: &str) -> Result<Vec<Token<'_>>> {
    require(s.len() <= 2048, "LIMIT")?;
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let start = i;
        let c = b[i];
        i += 1;
        match c {
            b' ' | b'\t' | b'\r' | b'\n' => continue,
            b'0'..=b'9' => {
                while b.get(i).is_some_and(u8::is_ascii_digit) {
                    i += 1
                }
                if b.get(i) == Some(&b'.') && b.get(i + 1).is_some_and(u8::is_ascii_digit) {
                    i += 1;
                    while b.get(i).is_some_and(u8::is_ascii_digit) {
                        i += 1
                    }
                }
                if matches!(b.get(i), Some(b'e' | b'E')) {
                    i += 1;
                    if matches!(b.get(i), Some(b'+' | b'-')) {
                        i += 1
                    }
                    if !b.get(i).is_some_and(u8::is_ascii_digit) {
                        return Err(Token(&s[start..i], start).err("TOKEN"));
                    }
                    while b.get(i).is_some_and(u8::is_ascii_digit) {
                        i += 1
                    }
                }
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                while b
                    .get(i)
                    .is_some_and(|x| x.is_ascii_alphanumeric() || *x == b'_')
                {
                    i += 1
                }
                require(i - start <= 64, "LIMIT")?
            }
            b'=' | b'!' | b'<' | b'>' if b.get(i) == Some(&b'=') => i += 1,
            b'+' | b'-' | b'*' | b'/' | b'%' | b'^' | b'(' | b')' | b',' | b'<' | b'>' => {}
            _ => {
                return Err(Token(
                    &s[start..start + s[start..].chars().next().unwrap().len_utf8()],
                    start,
                )
                .err("TOKEN"))
            }
        }
        require(out.len() < 512, "LIMIT")?;
        out.push(Token(&s[start..i], start))
    }
    out.push(Token("", i));
    Ok(out)
}
enum Op {
    Value(f64),
    Slot(usize),
    Unary(fn(f64) -> f64),
    Binary(fn(f64, f64) -> f64),
    If,
    And,
    Or,
    Clamp,
}
struct Node {
    op: Op,
    args: Vec<Node>,
    boolean: bool,
    depth: usize,
}
impl Node {
    fn run(&self, v: &[f64]) -> Option<f64> {
        let a = |i: usize| self.args[i].run(v);
        let z = match self.op {
            Op::Value(x) => x,
            Op::Slot(i) => v[i],
            Op::Unary(f) => f(a(0)?),
            Op::Binary(f) => f(a(0)?, a(1)?),
            Op::And => {
                if a(0)? == 0. {
                    0.
                } else {
                    a(1)?
                }
            }
            Op::Or => {
                if a(0)? != 0. {
                    1.
                } else {
                    a(1)?
                }
            }
            Op::If => a(if a(0)? != 0. { 1 } else { 2 })?,
            Op::Clamp => {
                let (x, l, h) = (a(0)?, a(1)?, a(2)?);
                if l > h {
                    return None;
                }
                x.clamp(l, h)
            }
        };
        z.is_finite().then_some(z)
    }
}
pub struct Expression {
    root: Node,
    arity: usize,
    pub cost: usize,
}
impl Expression {
    pub fn evaluate(&self, args: &[f64]) -> Option<f64> {
        if args.len() != self.arity {
            return None;
        }
        self.root.run(args)
    }
}
struct Parser<'a> {
    tokens: Vec<Token<'a>>,
    i: usize,
    n: usize,
    cost: usize,
    scope: &'a [String],
}
fn truth(v: bool) -> f64 {
    u8::from(v) as f64
}
impl Parser<'_> {
    fn eat(&mut self, s: &str) -> bool {
        if self.tokens[self.i].0 == s {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn node(&mut self, t: Token, mut args: Vec<Node>) -> Result<Node> {
        use Op::*;
        self.n += 1;
        require(self.n <= 256, "LIMIT")?;
        let depth = 1 + args.iter().map(|n| n.depth).max().unwrap_or_default();
        require(depth <= 32, "LIMIT")?;
        let s = t.0;
        self.cost +=
            if FUN[..13].contains(&s) || matches!(s, "^" | "atan2" | "pow" | "log10" | "log2") {
                16
            } else {
                1
            };
        let op = match s {
            "pi" => Value(std::f64::consts::PI),
            "e" => Value(std::f64::consts::E),
            "true" | "false" => Value(truth(s == "true")),
            "if" => If,
            "and" => And,
            "or" => Or,
            "clamp" => Clamp,
            "not" => Unary(|x| truth(x == 0.)),
            "+" if args.len() == 1 => Unary(|x| x),
            "-" if args.len() == 1 => Unary(|x| -x),
            "+" => Binary(|x, y| x + y),
            "-" => Binary(|x, y| x - y),
            "*" => Binary(|x, y| x * y),
            "/" => Binary(|x, y| x / y),
            "%" => Binary(|x, y| x % y),
            "^" | "pow" => Binary(f64::powf),
            "==" => Binary(|x, y| truth(x == y)),
            "!=" => Binary(|x, y| truth(x != y)),
            "<" => Binary(|x, y| truth(x < y)),
            ">" => Binary(|x, y| truth(x > y)),
            "<=" => Binary(|x, y| truth(x <= y)),
            ">=" => Binary(|x, y| truth(x >= y)),
            "sin" => Unary(f64::sin),
            "cos" => Unary(f64::cos),
            "tan" => Unary(f64::tan),
            "asin" => Unary(f64::asin),
            "acos" => Unary(f64::acos),
            "atan" => Unary(f64::atan),
            "sinh" => Unary(f64::sinh),
            "cosh" => Unary(f64::cosh),
            "tanh" => Unary(f64::tanh),
            "sqrt" => Unary(f64::sqrt),
            "cbrt" => Unary(f64::cbrt),
            "exp" => Unary(f64::exp),
            "ln" => Unary(f64::ln),
            "log2" => Unary(f64::log2),
            "log10" => Unary(f64::log10),
            "abs" => Unary(f64::abs),
            "sign" => Unary(|x| if x == 0. { x } else { x.signum() }),
            "round" => Unary(f64::round),
            "floor" => Unary(f64::floor),
            "ceil" => Unary(f64::ceil),
            "trunc" => Unary(f64::trunc),
            "atan2" => Binary(|y, x| {
                if x == 0. && y == 0. {
                    f64::NAN
                } else {
                    y.atan2(x)
                }
            }),
            "min" => Binary(|x, y| if x.total_cmp(&y).is_lt() { x } else { y }),
            "max" => Binary(|x, y| if x.total_cmp(&y).is_gt() { x } else { y }),
            _ if s.starts_with(|c: char| c.is_ascii_digit()) => {
                let v = s.parse::<f64>().map_err(|_| t.err("TOKEN"))?;
                if !v.is_finite() {
                    return Err(t.err("NONFINITE_LITERAL"));
                }
                Value(v)
            }
            _ => Slot(
                self.scope
                    .iter()
                    .position(|v| v == s)
                    .ok_or_else(|| t.err("UNBOUND"))?,
            ),
        };
        if args.len()
            != match op {
                If | Clamp => 3,
                Value(_) | Slot(_) => 0,
                Unary(_) => 1,
                _ => 2,
            }
        {
            return Err(t.err("ARITY"));
        }
        let valid = match op {
            And | Or => args[0].boolean && args[1].boolean,
            If => args[0].boolean && args[1].boolean == args[2].boolean,
            _ if s == "not" => args[0].boolean,
            _ if matches!(s, "==" | "!=") => args[0].boolean == args[1].boolean,
            _ => !args.iter().any(|a| a.boolean),
        };
        if !valid {
            return Err(t.err("TYPE"));
        }
        let boolean = matches!(
            s,
            "not" | "and" | "or" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "true" | "false"
        ) || s == "if" && args[1].boolean;
        args.shrink_to_fit();
        Ok(Node {
            op,
            args,
            boolean,
            depth,
        })
    }
    fn parse(&mut self, min: u8, d: usize) -> Result<Node> {
        require(d <= 32, "LIMIT")?;
        let t = self.tokens[self.i];
        if t.0.is_empty() {
            return Err(t.err("SYNTAX"));
        }
        self.i += 1;
        let mut left = match t.0 {
            "(" => {
                let x = self.parse(0, d + 1)?;
                if !self.eat(")") {
                    return Err(self.tokens[self.i].err("SYNTAX"));
                }
                x
            }
            "+" | "-" | "not" if t.0 != "not" || min <= 3 => {
                let arg = self.parse(if t.0 == "not" { 3 } else { 7 }, d + 1)?;
                self.node(t, vec![arg])?
            }
            ")" | "," | "and" | "or" | "not" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "*"
            | "/" | "%" | "^" => return Err(t.err("SYNTAX")),
            _ => {
                let mut a = vec![];
                if self.eat("(") {
                    if !FUN.contains(&t.0) {
                        return Err(t.err("UNBOUND"));
                    }
                    if !self.eat(")") {
                        loop {
                            a.push(self.parse(0, d + 1)?);
                            if self.eat(")") {
                                break;
                            }
                            if !self.eat(",") {
                                return Err(self.tokens[self.i].err("SYNTAX"));
                            }
                        }
                    }
                }
                self.node(t, a)?
            }
        };
        let mut cmp = false;
        loop {
            let t = self.tokens[self.i];
            let p = match t.0 {
                "or" => 1,
                "and" => 2,
                "==" | "!=" | "<" | ">" | "<=" | ">=" => 4,
                "+" | "-" => 5,
                "*" | "/" | "%" => 6,
                "^" => 8,
                _ => break,
            };
            if p < min {
                break;
            }
            if p == 4 {
                if cmp {
                    return Err(t.err("SYNTAX"));
                }
                cmp = true
            }
            self.i += 1;
            let r = self.parse(if p == 8 { p } else { p + 1 }, d + 1)?;
            left = self.node(t, vec![left, r])?;
        }
        Ok(left)
    }
}
pub fn compile(text: &str, scope: &[String]) -> Result<Expression> {
    require(
        scope.len() <= 64
            && scope
                .iter()
                .enumerate()
                .all(|(i, k)| name(k) && !scope[..i].contains(k)),
        "BINDING",
    )?;
    let mut p = Parser {
        tokens: lex(text)?,
        i: 0,
        n: 0,
        cost: 0,
        scope,
    };
    let root = p.parse(0, 0)?;
    if !p.tokens[p.i].0.is_empty() {
        return Err(p.tokens[p.i].err("SYNTAX"));
    }
    require(!root.boolean, "TYPE")?;
    Ok(Expression {
        root,
        arity: scope.len(),
        cost: p.cost,
    })
}
