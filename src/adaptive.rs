use super::{session::*, *};
#[derive(Clone, Copy)]
struct Point {
    t: f64,
    x: f64,
    y: f64,
    ok: bool,
}
fn option(v: &V, default: f64, max: f64) -> Result<f64> {
    let n = if v.is_null() { default } else { num(v)? };
    require(n > 0. && n <= max, "GRID")?;
    Ok(n)
}
pub fn resolve(s: &V, v: &V, mut f: Formula, strict: bool, b: &mut Budget) -> Result<Columns> {
    let g = &s["sampling"];
    keys(g, "mode tolerancePx breaks intervals")?;
    let tol = option(&g["tolerancePx"], 0.75, f64::MAX)?;
    let (mut lo, mut hi) = domain(&s["domain"])?;
    let dir = (hi - lo).signum();
    let dpr = option(&v["dpr"], 1., 4.)?;
    let w = option(&v["width"], 900., 8192.)? * dpr;
    let h = option(&v["height"], 520., 8192.)? * dpr;
    if f.x.is_none() && !v["x"].is_null() {
        let (x, z) = domain(&v["x"])?;
        let l = x.max(lo.min(hi));
        let r = z.min(lo.max(hi));
        require(l < r, "GRID")?;
        (lo, hi) = if dir > 0. { (l, r) } else { (r, l) }
    }
    let span = (hi - lo).abs();
    require(span.is_finite() && span > 0., "GRID")?;
    let mut breaks = vec![];
    if let Some(values) = g.get("breaks") {
        require(list(values)?.len() <= 32, "LIMIT")?;
        for a in list(values)? {
            breaks.push(num(a)?)
        }
    }
    let mut grid: Vec<_> = (0..=32).map(|i| lerp(lo, hi, i as f64 / 32.)).collect();
    grid.extend(
        breaks
            .iter()
            .filter(|t| (**t - lo) * dir > 0. && (hi - **t) * dir > 0.),
    );
    let mut intervals = vec![];
    if let Some(ls) = g.get("intervals") {
        let ls = list(ls)?;
        require(!ls.is_empty() && ls.len() <= 32, "GRID")?;
        let mut last = None;
        for pair in ls {
            let (l, h) = domain(pair)?;
            require(l < h, "GRID")?;
            if let Some(end) = last {
                require(end < l, "GRID")?;
                let t = lerp(end, l, 0.5);
                if (t - lo) * dir > 0. && (hi - t) * dir > 0. {
                    grid.push(t)
                }
            }
            for t in [l, h] {
                if (t - lo) * dir > 0. && (hi - t) * dir > 0. {
                    grid.push(t)
                }
            }
            intervals.push((l, h));
            last = Some(h)
        }
    }
    grid.sort_by(|x, y| (x * dir).total_cmp(&(y * dir)));
    grid.dedup();
    let mut cache = std::collections::HashMap::new();
    let pair = f.x.is_some();
    let cost = f.cost();
    let calls = 1 + usize::from(pair);
    let mut sample = |t: f64, b: &mut Budget| -> Result<Point> {
        if let Some(&p) = cache.get(&t.to_bits()) {
            return Ok(p);
        }
        if breaks.contains(&t)
            || !intervals.is_empty() && !intervals.iter().any(|&(l, h)| t >= l && t <= h)
        {
            let p = Point {
                t,
                x: t,
                y: f64::NAN,
                ok: false,
            };
            cache.insert(t.to_bits(), p);
            return Ok(p);
        }
        b.charge(1, cost, calls)?;
        let (x, y) = f.eval(t);
        let excluded = breaks.contains(&t);
        let ok = x.is_finite()
            && y.is_finite()
            && (v["logX"] != true || x > 0.)
            && (v["logY"] != true || y > 0.)
            && !excluded;
        require(ok || excluded || !strict, "EVALUATION")?;
        let p = Point { t, x, y, ok };
        cache.insert(t.to_bits(), p);
        Ok(p)
    };
    let initial: Vec<_> = grid
        .into_iter()
        .map(|t| sample(t, b))
        .collect::<Result<_>>()?;
    let axis = |key: &str, log: bool, pixels: f64, get: fn(Point) -> f64| -> Result<_> {
        let map = move |x: f64| if log { x.ln() } else { x };
        let (l, r) = if v[key].is_null() {
            initial
                .iter()
                .filter(|p| p.ok)
                .map(|p| map(get(*p)))
                .fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), x| {
                    (l.min(x), h.max(x))
                })
        } else {
            let (l, r) = domain(&v[key])?;
            require(l < r && (!log || l > 0.), "GRID")?;
            (map(l), map(r))
        };
        let scale = pixels / if r > l { r - l } else { 1. };
        Ok(move |p: Point| (map(get(p)) - l) * scale)
    };
    let px = axis("x", v["logX"] == true, w, |p| p.x)?;
    let py = axis("y", v["logY"] == true, h, |p| p.y)?;
    let mut stack: Vec<_> = initial.windows(2).rev().map(|w| (w[0], w[1], 0)).collect();
    let mut out = Columns::default();
    let emit = |out: &mut Columns, p: Point, gap: bool| {
        out.push(
            p.t,
            if !p.ok && pair { 0. } else { p.x },
            if gap || !p.ok { f64::NAN } else { p.y },
            false,
        )
    };
    b.reserve(initial.len())?;
    emit(&mut out, initial[0], false)?;
    while let Some((a, z, depth)) = stack.pop() {
        b.check()?;
        if b.calls + 3 * calls > 2 * b.max
            || b.work + 3 * cost > if b.max == 32768 { 1048576 } else { 128000000 }
        {
            out.limited = true;
            emit(&mut out, z, true)?;
            continue;
        }
        let mid = sample(lerp(a.t, z.t, 0.5), b)?;
        let five = [
            a,
            sample(lerp(a.t, z.t, 0.25), b)?,
            mid,
            sample(lerp(a.t, z.t, 0.75), b)?,
            z,
        ];
        let invalid = five.iter().any(|p| !p.ok);
        let mut err = 0.0_f64;
        if !invalid {
            for (j, p) in five.iter().enumerate().take(4).skip(1) {
                let q = j as f64 / 4.;
                let e = (px(*p) - lerp(px(a), px(z), q)).hypot(py(*p) - lerp(py(a), py(z), q));
                err = if e.is_finite() {
                    err.max(e)
                } else {
                    f64::INFINITY
                }
            }
        }
        let width = (a.t - z.t).abs();
        let clipped = !pair
            && !invalid
            && !v["y"].is_null()
            && width <= span / 64.
            && (five.iter().all(|p| py(*p) < 0.) || five.iter().all(|p| py(*p) > h));
        let localized = !pair && invalid && (px(a) - px(z)).abs() <= tol;
        if !localized
            && !clipped
            && five.iter().any(|p| p.ok)
            && (invalid || err > tol || width > span / 64.)
        {
            if depth < 16
                && width > span * 1e-12
                && a.t != mid.t
                && mid.t != z.t
                && b.splits < 8192
                && b.points < b.max
            {
                b.splits += 1;
                b.reserve(1)?;
                stack.push((mid, z, depth + 1));
                stack.push((a, mid, depth + 1));
                continue;
            }
            out.limited = true;
        }
        emit(
            &mut out,
            z,
            if invalid {
                a.ok && z.ok
            } else {
                err > tol && (px(z) - px(a)).hypot(py(z) - py(a)) > w.max(h)
            },
        )?
    }
    Ok(out)
}
