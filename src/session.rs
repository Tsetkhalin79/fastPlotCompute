use super::*;
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
pub(crate) type Map<T> = BTreeMap<String, T>;
pub(crate) fn num(v: &V) -> Result<f64> {
    v.as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| error("NUMBER"))
}
pub(crate) fn size(v: &V, max: usize) -> Result<usize> {
    let x = num(v)?;
    require(x >= 1. && x.fract() == 0. && x <= max as f64, "LIMIT")?;
    Ok(x as usize)
}
pub(crate) fn list(v: &V) -> Result<&Vec<V>> {
    v.as_array().ok_or_else(|| error("INVALID_SOURCE"))
}
pub(crate) fn text(v: &V) -> Result<&str> {
    v.as_str().ok_or_else(|| error("INVALID_SOURCE"))
}
pub(crate) fn keys(v: &V, allowed: &str) -> Result<()> {
    require(
        v.as_object()
            .is_some_and(|o| o.keys().all(|k| allowed.split_whitespace().any(|a| a == k))),
        "INVALID_SOURCE",
    )
}
pub(crate) fn domain(v: &V) -> Result<(f64, f64)> {
    require(list(v)?.len() == 2, "GRID")?;
    Ok((num(&v[0])?, num(&v[1])?))
}
pub(crate) fn lerp(a: f64, b: f64, q: f64) -> f64 {
    if a.signum() == b.signum() {
        a + (b - a) * q
    } else {
        a * (1. - q) + b * q
    }
}
#[derive(Default)]
pub struct Columns {
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    pub argument: Vec<f64>,
    pub mask: Vec<u8>,
    pub limited: bool,
    pub level: Option<f64>,
    pub components: Vec<usize>,
    pub shape: Option<[usize; 2]>,
    pub deps: Vec<String>,
    pub revision: u64,
}
impl Columns {
    pub(crate) fn push(&mut self, t: f64, x: f64, y: f64, strict: bool) -> Result<()> {
        let ok = x.is_finite() && y.is_finite();
        require(ok || !strict, "EVALUATION")?;
        self.argument.push(t);
        self.x.push(if x.is_finite() { x } else { 0. });
        self.y.push(if ok { y } else { 0. });
        self.mask.push(u8::from(!ok));
        Ok(())
    }
    pub(crate) fn at(&self, i: usize) -> f64 {
        if self.mask[i] == 0 {
            self.y[i]
        } else {
            f64::NAN
        }
    }
}
pub(crate) struct Budget<'a> {
    pub max: usize,
    pub cells: usize,
    pub points: usize,
    pub work: usize,
    pub calls: usize,
    pub splits: usize,
    pub cancel: &'a AtomicBool,
}
impl Budget<'_> {
    pub fn check(&self) -> Result<()> {
        require(!self.cancel.load(Ordering::Relaxed), "CANCELLED")
    }
    pub fn charge(&mut self, n: usize, cost: usize, calls: usize) -> Result<()> {
        self.check()?;
        self.work = self.work.saturating_add(n.saturating_mul(cost));
        self.calls = self.calls.saturating_add(n.saturating_mul(calls));
        require(
            self.calls <= 2 * self.max
                && self.work
                    <= if self.max == 32768 {
                        1048576
                    } else {
                        128000000
                    },
            "LIMIT",
        )
    }
    pub fn field(&mut self, n: usize) -> Result<()> {
        self.cells = self.cells.saturating_add(n);
        require(
            self.cells <= if self.max == 32768 { 65536 } else { 1048576 },
            "LIMIT",
        )
    }
    pub fn reserve(&mut self, n: usize) -> Result<()> {
        require(n > 0 && n <= self.max - self.points, "LIMIT")?;
        self.points += n;
        Ok(())
    }
}
#[derive(Default)]
pub struct Session {
    cache: Map<Arc<Expression>>,
    prev: Map<(String, Arc<Columns>)>,
    pub compilations: usize,
    pub revision: u64,
    pub cancel: Arc<AtomicBool>,
}
pub struct Snapshot {
    pub series: Vec<Arc<Columns>>,
    pub order: Vec<String>,
    pub changed: Vec<String>,
    pub work: usize,
    pub calls: usize,
}
pub(crate) struct Formula {
    pub y: Arc<Expression>,
    pub x: Option<Arc<Expression>>,
    pub slots: Vec<f64>,
}
impl Formula {
    pub fn eval(&mut self, t: f64) -> (f64, f64) {
        self.slots[0] = t;
        (
            self.x
                .as_ref()
                .map_or(t, |x| x.evaluate(&self.slots).unwrap_or(f64::NAN)),
            self.y.evaluate(&self.slots).unwrap_or(f64::NAN),
        )
    }
    pub fn cost(&self) -> usize {
        self.y.cost + self.x.as_ref().map_or(0, |x| x.cost)
    }
}
pub(crate) fn bindings(v: &V) -> Result<Map<f64>> {
    let mut p = Map::new();
    if !v.is_null() {
        let o = v.as_object().ok_or_else(|| error("BINDING"))?;
        require(o.len() <= 32, "LIMIT")?;
        for (k, x) in o {
            require(expression::name(k), "BINDING")?;
            p.insert(k.clone(), num(x)?);
        }
    }
    Ok(p)
}
fn dependencies(s: &V) -> Result<Vec<String>> {
    if s.is_null() {
        return Ok(vec![]);
    }
    if let Some(o) = s["sources"].as_object() {
        require(!o.is_empty() && o.len() <= 16, "LIMIT")?;
        return o.values().map(|x| Ok(text(x)?.to_owned())).collect();
    }
    for v in [&s["grid"]["input"], &s["input"], &s["sampling"]["input"]] {
        if !v.is_null() {
            return Ok(vec![text(v)?.to_owned()]);
        }
    }
    Ok(vec![])
}
impl Session {
    pub fn program(&mut self, t: &str, scope: &[String]) -> Result<Arc<Expression>> {
        require(
            t.len() <= 2048 && scope.len() <= 64 && scope.iter().all(|k| expression::name(k)),
            "LIMIT",
        )?;
        let key = format!("{}:{}", scope.join(","), t);
        if let Some(e) = self.cache.get(&key) {
            return Ok(e.clone());
        }
        let e = Arc::new(compile(t, scope)?);
        if self.cache.len() >= 48 {
            self.cache.clear()
        }
        self.cache.insert(key, e.clone());
        self.compilations += 1;
        Ok(e)
    }
    pub(crate) fn formula(
        &mut self,
        s: &V,
        mut names: Vec<String>,
        params: &Map<f64>,
    ) -> Result<Formula> {
        require(
            s["language"] == "fpel" && s["languageVersion"] == 1,
            "VERSION",
        )?;
        let mut p = params.clone();
        p.extend(bindings(&s["parameters"])?);
        require(p.len() <= 32, "LIMIT")?;
        let mut slots = vec![0.; names.len()];
        slots.extend(p.values());
        names.extend(p.keys().cloned());
        let pair = s["kind"] == "parametric";
        let x = if pair {
            keys(&s["expressions"], "x y")?;
            Some(self.program(text(&s["expressions"]["x"])?, &names)?)
        } else {
            None
        };
        let y = self.program(
            text(if pair {
                &s["expressions"]["y"]
            } else {
                &s["expression"]
            })?,
            &names,
        )?;
        Ok(Formula { x, y, slots })
    }
    pub(crate) fn curve(&mut self, s: &V, p: &Map<f64>) -> Result<Formula> {
        let var = if !s["variable"].is_null() {
            text(&s["variable"])?
        } else if s["kind"] == "parametric" {
            "t"
        } else if s["kind"] == "discrete" {
            "n"
        } else {
            "x"
        };
        self.formula(s, vec![var.to_owned()], p)
    }
    pub fn resolve(&mut self, d: &V, local: bool) -> Result<Snapshot> {
        let p = bindings(&d["parameters"])?;
        let rows = list(&d["sources"])?;
        require(!rows.is_empty() && rows.len() <= 16, "LIMIT")?;
        let mut specs = Map::new();
        let mut edges = 0;
        let mut fan = Map::new();
        for r in rows {
            keys(r, "id revision errors source data")?;
            let id = text(&r["id"])?;
            require(
                r.get("errors").is_none() || matches!(text(&r["errors"])?, "gap" | "strict"),
                "INVALID_SOURCE",
            )?;
            require(
                id.len() <= 64
                    && !id.is_empty()
                    && !matches!(id, "constructor" | "prototype" | "__proto__")
                    && id.bytes().enumerate().all(|(i, c)| {
                        c == b'_' || c.is_ascii_alphabetic() || i > 0 && c.is_ascii_digit()
                    }),
                "INVALID_ID",
            )?;
            require(
                specs.insert(id.to_string(), &r["source"]).is_none()
                    && (r.get("source").is_some() ^ r.get("data").is_some()),
                "INVALID_SOURCE",
            )?;
            for k in dependencies(&r["source"])? {
                edges += 1;
                let count = fan.entry(k).or_insert(0);
                *count += 1;
                require(edges <= 32 && *count <= 8, "LIMIT")?
            }
        }
        let cancel = self.cancel.clone();
        let mut b = Budget {
            cells: 0,
            max: if local { 1000000 } else { 32768 },
            points: 0,
            work: 0,
            calls: 0,
            splits: 0,
            cancel: &cancel,
        };
        let mut next = Map::new();
        let mut done: Map<Arc<Columns>> = Map::new();
        let mut depths = Map::new();
        let mut changed = vec![];
        let mut order = vec![];
        let mut view = d["view"].clone();
        if view.is_null() {
            view = json!({})
        }
        keys(&view, "x y width height logX logY dpr")?;
        while done.len() < rows.len() {
            let n = done.len();
            for r in rows {
                b.check()?;
                let id = text(&r["id"])?;
                if done.contains_key(id) {
                    continue;
                }
                let s = &r["source"];
                let deps = dependencies(s)?;
                if deps.iter().any(|k| !done.contains_key(k)) {
                    continue;
                }
                let depth = 1 + deps.iter().map(|k| depths[k]).max().unwrap_or(0usize);
                require(depth <= 8, "LIMIT")?;
                depths.insert(id.into(), depth);
                let parents: Vec<_> = deps.iter().map(|k| done[k].as_ref()).collect();
                let recurrence = s["kind"] == "recurrence";
                let mut sig = if recurrence {
                    let mut body = s.clone();
                    body["count"] = V::Null;
                    format!("{}{}{}", body, r["errors"], local)
                } else {
                    format!("{}{}{}{}", s, r["data"], r["errors"], local)
                };
                if s["sampling"]["mode"] == "adaptive" {
                    sig.push_str(&view.to_string())
                }
                if !s.is_null() && s["kind"] != "transform" {
                    let body = format!("{}{}", s["expression"], s["expressions"]);
                    for (k, x) in &p {
                        if body
                            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                            .any(|w| w == k)
                        {
                            sig.push_str(&format!("|{k}:{x}"))
                        }
                    }
                }
                for k in p.keys() {
                    sig.push_str(&format!(":{k}"))
                }
                sig.push_str(&format!(":{}", r["revision"]));
                for a in &parents {
                    sig.push_str(&format!("#{}", a.revision))
                }
                let prior = self
                    .prev
                    .get(id)
                    .filter(|(k, old)| *k == sig && !old.limited)
                    .map(|(_, old)| old.clone());
                let count = if recurrence {
                    size(&s["count"], b.max)?
                } else {
                    0
                };
                let result = if let Some(old) = prior
                    .as_ref()
                    .filter(|old| !recurrence || old.x.len() == count)
                {
                    if old.shape.is_some() {
                        b.field(old.x.len())?
                    } else {
                        if !old.x.is_empty() {
                            b.reserve(old.x.len())?
                        }
                    }
                    old.clone()
                } else {
                    let mut col = if recurrence {
                        self.recurrence(r, &parents, &p, &mut b, prior.as_deref())
                    } else {
                        self.execute(r, &parents, &specs, &p, &view, &mut b)
                    }
                    .map_err(|mut e| {
                        e["sourceId"] = id.into();
                        e["path"] = "source".into();
                        e
                    })?;
                    col.limited |= parents.iter().any(|r| r.limited);
                    col.deps = deps;
                    col.revision = self.revision + 1;
                    changed.push(id.to_owned());
                    Arc::new(col)
                };
                next.insert(id.to_owned(), (sig, result.clone()));
                done.insert(id.into(), result);
                order.push(id.to_owned());
            }
            require(done.len() > n, "CYCLE")?
        }
        self.prev = next;
        self.revision += 1;
        Ok(Snapshot {
            series: rows
                .iter()
                .map(|r| done[r["id"].as_str().unwrap()].clone())
                .collect(),
            order,
            changed,
            work: b.work,
            calls: b.calls,
        })
    }
}
