use super::{session::*, *};
fn axis(a: &V) -> Result<Vec<f64>> {
    let x = if let Some(v) = a.as_array() {
        require((2..=8192).contains(&v.len()), "LIMIT")?;
        v.iter().map(num).collect::<Result<Vec<_>>>()?
    } else {
        keys(a, "domain count")?;
        let (lo, hi) = domain(&a["domain"])?;
        let n = size(&a["count"], 8192)?;
        require(n >= 2, "GRID")?;
        (0..n)
            .map(|i| {
                if i == 0 {
                    lo
                } else if i == n - 1 {
                    hi
                } else {
                    lerp(lo, hi, i as f64 / (n - 1) as f64)
                }
            })
            .collect()
    };
    require(
        (x[x.len() - 1] - x[0]).is_finite() && x.windows(2).all(|p| p[0] < p[1]),
        "GRID",
    )?;
    Ok(x)
}
impl Session {
    pub(crate) fn field(
        &mut self,
        s: &V,
        parents: &[&Columns],
        p: &Map<f64>,
        strict: bool,
        b: &mut Budget,
    ) -> Result<Columns> {
        let raw = s["kind"] == "measuredField";
        let aliases = s.get("sources").is_some();
        if raw {
            keys(s, "kind grid values")?;
            require(parents.is_empty(), "GRID")?
        } else {
            keys(
                s,
                "kind grid sources language languageVersion parameters expression",
            )?;
            require(aliases ^ s.get("grid").is_some(), "GRID")?
        }
        let (x, y) = if let Some(r) = parents.first() {
            if !aliases {
                keys(&s["grid"], "input")?
            }
            let [nx, ny] = r.shape.ok_or_else(|| error("GRID"))?;
            (
                r.x[..nx].to_vec(),
                (0..ny).map(|j| r.argument[j * nx]).collect::<Vec<_>>(),
            )
        } else {
            keys(&s["grid"], "x y")?;
            (axis(&s["grid"]["x"])?, axis(&s["grid"]["y"])?)
        };
        let (nx, ny) = (x.len(), y.len());
        let n = nx.checked_mul(ny).ok_or_else(|| error("LIMIT"))?;
        b.field(n)?;
        for r in parents {
            require(
                r.shape == Some([nx, ny])
                    && x == r.x[..nx]
                    && y.iter().enumerate().all(|(j, &v)| r.argument[j * nx] == v),
                "GRID",
            )?
        }
        let mut out = Columns {
            shape: Some([nx, ny]),
            ..Default::default()
        };
        if raw {
            let values = list(&s["values"])?;
            require(values.len() == n, "GRID")?;
            b.charge(n, 1, 0)?;
            for (i, v) in values.iter().enumerate() {
                if i % 128 == 0 {
                    b.check()?
                }
                out.push(
                    y[i / nx],
                    x[i % nx],
                    if v.is_null() { f64::NAN } else { num(v)? },
                    strict,
                )?
            }
        } else {
            let mut names = vec!["x".into(), "y".into()];
            if aliases {
                names.extend(
                    s["sources"]
                        .as_object()
                        .ok_or_else(|| error("GRID"))?
                        .keys()
                        .cloned(),
                )
            }
            let mut f = self.formula(s, names, p)?;
            b.charge(n, f.cost() + parents.len(), 1)?;
            for i in 0..n {
                if i % 128 == 0 {
                    b.check()?
                }
                f.slots[0] = x[i % nx];
                f.slots[1] = y[i / nx];
                let mut ok = true;
                if aliases {
                    for (j, r) in parents.iter().enumerate() {
                        ok &= r.mask[i] == 0;
                        f.slots[2 + j] = r.y[i]
                    }
                }
                let z = if ok { f.y.evaluate(&f.slots) } else { None };
                out.push(y[i / nx], x[i % nx], z.unwrap_or(f64::NAN), strict)?
            }
        }
        Ok(out)
    }
}
