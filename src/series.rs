use super::{session::*, *};
fn integer(v: f64) -> bool {
    v.fract() == 0. && v.abs() <= 9007199254740991.
}
pub(crate) fn grid(
    s: &V,
    b: &mut Budget,
    discrete: bool,
    parents: &[&Columns],
) -> Result<Vec<f64>> {
    let (a, z) = domain(&s["domain"])?;
    let g = &s["sampling"];
    let span = (z - a).abs();
    require(!discrete || integer(a) && integer(z), "GRID")?;
    let mut step = 0.;
    let n = match text(&g["mode"])? {
        "reference" => {
            keys(g, "mode input")?;
            let x = &parents.first().ok_or_else(|| error("GRID"))?.x;
            b.reserve(x.len())?;
            require(!discrete || x.iter().all(|v| integer(*v)), "GRID")?;
            return Ok(x.clone());
        }
        "values" => {
            keys(g, "mode values")?;
            let x = list(&g["values"])?;
            b.reserve(x.len())?;
            return x
                .iter()
                .map(|u| {
                    let v = num(u)?;
                    require(!discrete || integer(v), "GRID")?;
                    Ok(v)
                })
                .collect();
        }
        "fixed" if g.get("count").is_some() => {
            keys(g, "mode count")?;
            let n = size(&g["count"], b.max)?;
            require((a == z) == (n == 1), "GRID")?;
            if discrete && n > 1 {
                step = span / (n - 1) as f64;
                require(integer(step) && integer(span), "GRID")?
            }
            n
        }
        "fixed" => {
            keys(g, "mode step")?;
            step = num(&g["step"])?;
            require(
                step > 0. && (!discrete || integer(step) && integer(span) && span % step == 0.),
                "GRID",
            )?;
            let q = span / step;
            require(q <= b.max as f64, "LIMIT")?;
            if a == z {
                1
            } else if q.round() > 0. && (q - q.round()).abs() <= f64::EPSILON * q * 2. {
                1 + q.round() as usize
            } else {
                1 + q.ceil().max(1.) as usize
            }
        }
        _ => return Err(error("GRID")),
    };
    b.reserve(n)?;
    let mut x = Vec::with_capacity(n);
    let dir = (z - a).signum();
    for i in 0..n {
        let v = if i == 0 {
            a
        } else if i == n - 1 {
            z
        } else if step > 0. {
            a + dir * i as f64 * step
        } else {
            lerp(a, z, i as f64 / (n - 1) as f64)
        };
        require(
            v.is_finite() && (i == 0 || dir * (v - x[i - 1]) > 0.),
            "GRID",
        )?;
        x.push(v)
    }
    Ok(x)
}
impl Session {
    pub(crate) fn execute(
        &mut self,
        r: &V,
        parents: &[&Columns],
        specs: &Map<&V>,
        p: &Map<f64>,
        view: &V,
        b: &mut Budget,
    ) -> Result<Columns> {
        let mut out = Columns::default();
        let strict = r["errors"] == "strict";
        let s = &r["source"];
        if let Some(data) = r.get("data") {
            let rows = list(data)?;
            b.reserve(rows.len())?;
            for row in rows {
                keys(row, "x y")?;
                let x = num(&row["x"])?;
                out.push(
                    x,
                    x,
                    if row.get("y") == Some(&V::Null) {
                        f64::NAN
                    } else {
                        num(&row["y"])?
                    },
                    strict,
                )?
            }
            return Ok(out);
        }
        if s["kind"] == "implicit" {
            return self.implicit(s, parents, p, strict, b);
        }
        if matches!(text(&s["kind"])?, "measuredField" | "scalarField") {
            return self.field(s, parents, p, strict, b);
        }
        require(!parents.iter().any(|p| p.shape.is_some()), "GRID")?;
        match text(&s["kind"])? {
            "function" | "discrete" | "parametric" => {
                keys(
                    s,
                    if s["kind"] == "parametric" {
                        "kind language languageVersion variable domain sampling parameters expressions"
                    } else {
                        "kind language languageVersion variable domain sampling parameters expression"
                    },
                )?;
                require(
                    !(s["kind"] == "parametric" && s["sampling"]["mode"] == "reference"),
                    "GRID",
                )?;
                let mut f = self.curve(s, p)?;
                let discrete = s["kind"] == "discrete";
                if s["sampling"]["mode"] == "adaptive" {
                    require(!discrete, "GRID")?;
                    return super::adaptive::resolve(s, view, f, strict, b);
                }
                let x = grid(s, b, discrete, parents)?;
                b.charge(x.len(), f.cost(), 1 + usize::from(f.x.is_some()))?;
                for (i, t) in x.into_iter().enumerate() {
                    if i % 128 == 0 {
                        b.check()?
                    }
                    let (x, y) = f.eval(t);
                    out.push(t, x, y, strict)?
                }
            }
            "transform" => {
                return transform(
                    s,
                    parents.first().ok_or_else(|| error("DEPENDENCY"))?,
                    strict,
                    b,
                )
            }
            "derived" => {
                keys(
                    s,
                    "kind language languageVersion expression parameters sources alignment",
                )?;
                let aliases = s["sources"].as_object().ok_or_else(|| error("BINDING"))?;
                let names: Vec<_> = aliases.keys().cloned().collect();
                let a = &s["alignment"];
                let mode = text(&a["mode"])?;
                if mode == "resample" {
                    keys(a, "mode method domain sampling")?
                } else if mode != "reference" {
                    keys(a, "mode")?
                }
                let k = if mode == "reference" {
                    keys(a, "mode reference modelEvaluation missing")?;
                    require(
                        a["modelEvaluation"] == "exact" && a["missing"] == "gap",
                        "GRID",
                    )?;
                    names
                        .iter()
                        .position(|v| a["reference"] == *v)
                        .ok_or_else(|| error("GRID"))?
                } else {
                    0
                };
                let mut f = self.formula(s, names, p)?;
                let mut access = std::collections::BTreeMap::new();
                for (j, v) in aliases.values().enumerate() {
                    let parent = parents[j];
                    let spec = specs[text(v)?];
                    if mode == "reference" && j != k && spec["kind"] == "function" {
                        access.insert(j, (self.curve(spec, p)?, domain(&spec["domain"])?));
                        continue;
                    }
                    if mode != "index" && !(mode == "reference" && j == k) {
                        require(parent.x.windows(2).all(|w| w[0] < w[1]), "GRID")?
                    }
                    if matches!(mode, "exact" | "index") {
                        require(parent.x == parents[k].x, "GRID")?
                    } else if mode != "reference" || j != k {
                        require(spec["kind"] != "parametric", "GRID")?
                    }
                }
                let x = match mode {
                    "index" | "exact" | "reference" => {
                        b.reserve(parents[k].x.len())?;
                        parents[k].x.clone()
                    }
                    "resample" => {
                        require(
                            matches!(text(&a["method"])?, "linear" | "nearest" | "step")
                                && a["sampling"]["mode"] == "fixed",
                            "GRID",
                        )?;
                        grid(a, b, false, &[])?
                    }
                    "union" | "intersection" => {
                        let n: usize = parents.iter().map(|r| r.x.len()).sum();
                        require(n <= b.max, "LIMIT")?;
                        b.charge(n, 1 + n.ilog2() as usize, 0)?;
                        let mut x: Vec<_> =
                            parents.iter().flat_map(|r| r.x.iter().copied()).collect();
                        x.sort_unstable_by(f64::total_cmp);
                        x.dedup();
                        if mode == "intersection" {
                            x.retain(|v| {
                                parents.iter().all(|r| {
                                    r.x.binary_search_by(|u| u.partial_cmp(v).unwrap()).is_ok()
                                })
                            })
                        }
                        b.reserve(x.len())?;
                        x
                    }
                    _ => return Err(error("GRID")),
                };
                b.charge(
                    x.len(),
                    f.cost()
                        + parents.len()
                        + access.values().map(|(f, _)| f.cost()).sum::<usize>(),
                    1 + access.len(),
                )?;
                for (i, t) in x.into_iter().enumerate() {
                    if i % 128 == 0 {
                        b.check()?
                    }
                    for (j, r) in parents.iter().enumerate() {
                        f.slots[j] =
                            if matches!(mode, "index" | "exact") || mode == "reference" && j == k {
                                r.at(i)
                            } else if let Some((model, (u, v))) = access.get_mut(&j) {
                                if t < u.min(*v) || t > u.max(*v) {
                                    f64::NAN
                                } else {
                                    model.eval(t).1
                                }
                            } else {
                                let h = r.x.partition_point(|v| *v < t);
                                if r.x.get(h) == Some(&t) {
                                    r.at(h)
                                } else if mode != "resample"
                                    || h == 0
                                    || h == r.x.len()
                                    || r.mask[h - 1] + r.mask[h] > 0
                                {
                                    f64::NAN
                                } else {
                                    let dx = t - r.x[h - 1];
                                    match text(&a["method"])? {
                                        "step" => r.y[h - 1],
                                        "nearest" => {
                                            if dx <= r.x[h] - t {
                                                r.y[h - 1]
                                            } else {
                                                r.y[h]
                                            }
                                        }
                                        _ => lerp(r.y[h - 1], r.y[h], dx / (r.x[h] - r.x[h - 1])),
                                    }
                                }
                            }
                    }
                    let val = if f.slots.iter().all(|v| v.is_finite()) {
                        f.y.evaluate(&f.slots)
                    } else {
                        None
                    };
                    out.push(t, t, val.unwrap_or(f64::NAN), strict)?
                }
            }
            _ => return Err(error("UNSUPPORTED_SOURCE")),
        }
        Ok(out)
    }
}
fn transform(s: &V, r: &Columns, strict: bool, b: &mut Budget) -> Result<Columns> {
    require(
        (s.get("edge").is_none() || s["edge"] == "gap")
            && (s.get("missing").is_none() || s["missing"] == "reset"),
        "INVALID_SOURCE",
    )?;
    match text(&s["operator"])? {
        "lag" | "difference" | "movingAverage" => {
            keys(s, "kind operator input window edge missing")?
        }
        "scale" | "offset" => {
            keys(s, "kind operator input value edge missing")?;
            num(&s["value"])?;
        }
        "derivative" | "integral" | "cumulative" => keys(s, "kind operator input edge missing")?,
        _ => return Err(error("OPERATOR")),
    }
    let mut out = Columns::default();
    let n = r.x.len();
    b.reserve(n)?;
    b.charge(n, 8, 0)?;
    let op = text(&s["operator"])?;
    let w = if matches!(op, "lag" | "difference" | "movingAverage") {
        size(&s["window"], b.max)?
    } else {
        0
    };
    let mut sum = 0.;
    let mut c = 0.;
    let mut run = 0;
    for i in 0..n {
        if i % 128 == 0 {
            b.check()?
        }
        let v = r.y[i];
        let x = r.x[i];
        let t = r.argument[i];
        if r.mask[i] != 0 {
            run = 0;
            sum = 0.;
            c = 0.;
            out.push(t, x, f64::NAN, false)?;
            continue;
        }
        run += 1;
        let mut add = |value: f64| {
            let corrected = value - c;
            let next = sum + corrected;
            c = next - sum - corrected;
            sum = next;
            next
        };
        let y = match op {
            "offset" => v + num(&s["value"])?,
            "scale" => v * num(&s["value"])?,
            "movingAverage" => {
                if run > w {
                    add(-r.y[i - w]);
                }
                let total = add(v);
                if run < w {
                    out.push(t, x, f64::NAN, false)?;
                    continue;
                }
                total / w as f64
            }
            "lag" | "difference" => {
                if run <= w {
                    out.push(t, x, f64::NAN, false)?;
                    continue;
                }
                if op == "lag" {
                    r.y[i - w]
                } else {
                    v - r.y[i - w]
                }
            }
            "cumulative" => add(v),
            "integral" | "derivative" => {
                if run == 1 {
                    out.push(t, x, if op == "integral" { 0. } else { f64::NAN }, false)?;
                    continue;
                }
                let dx = x - r.x[i - 1];
                require(dx > 0. && dx.is_finite(), "GRID")?;
                if op == "derivative" {
                    (v - r.y[i - 1]) / dx
                } else {
                    add((r.y[i - 1] / 2. + v / 2.) * dx)
                }
            }
            _ => return Err(error("OPERATOR")),
        };
        if !y.is_finite() {
            run = 0;
            sum = 0.;
            c = 0.
        }
        out.push(t, x, y, strict)?
    }
    Ok(out)
}
