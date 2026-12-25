//! Indexed marching squares. Edge direction is canonical even across neighbouring cells.
use serde::Serialize;
use std::collections::HashMap;
type Edge = [usize; 2];
type Point = [f64; 2];
pub type Paths = Vec<Vec<Point>>;
#[derive(Default, Clone)]
pub struct Spec {
    pub filled: bool,
    pub levels: Option<Vec<f64>>,
    pub count: Option<usize>,
    pub step: Option<f64>,
}
pub struct Grid<'a> {
    pub x: &'a [f64],
    pub y: &'a [f64],
    pub v: &'a [Option<f64>],
}
#[derive(Serialize)]
pub struct Geometry {
    pub levels: Vec<f64>,
    pub lines: Vec<Paths>,
    pub bands: Vec<Paths>,
}
pub fn ordered(v: &[f64], min: usize, max: usize) -> bool {
    v.len() >= min
        && v.len() <= max
        && v.iter().all(|n| n.is_finite())
        && v.windows(2).all(|a| a[0] < a[1])
        && (v[v.len() - 1] - v[0]).is_finite()
}
const LIMIT: usize = 300000;
fn prepare(g: &Grid, o: &Spec) -> Result<Vec<f64>, String> {
    if !ordered(g.x, 2, 1000000)
        || !ordered(g.y, 2, 1000000)
        || g.v.len() > 1000000
        || g.x.len().checked_mul(g.y.len()) != Some(g.v.len())
    {
        return Err("Grid size or order".into());
    }
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for &a in g.v.iter().flatten() {
        if !a.is_finite() {
            return Err("Nonfinite node".into());
        }
        lo = lo.min(a);
        hi = hi.max(a);
    }
    if !(hi - lo).is_finite() {
        return Err("Empty or invalid range".into());
    }
    if o.levels.is_some() as u8 + o.count.is_some() as u8 + o.step.is_some() as u8 > 1 {
        return Err("Choose one level mode".into());
    }
    let n = o.count.unwrap_or(8);
    if !(1..=64).contains(&n) {
        return Err("Invalid count".into());
    }
    let mut levels = vec![];
    if let Some(v) = &o.levels {
        if !ordered(v, 1, 64) {
            return Err("Invalid levels".into());
        }
        levels.clone_from(v)
    } else if let Some(s) = o.step {
        if !s.is_finite() || s <= 0. || (hi - lo) / s > 65. {
            return Err("Invalid step".into());
        }
        for i in 1..=65 {
            let t = lo + s * i as f64;
            if t >= hi {
                break;
            }
            levels.push(t)
        }
        if !levels.is_empty() && !ordered(&levels, 1, 64) {
            return Err("Invalid step".into());
        }
    } else {
        for i in 1..=n {
            let t = lo + (hi - lo) * (i as f64 / (n + 1) as f64);
            if t > *levels.last().unwrap_or(&lo) && t < hi {
                levels.push(t)
            }
        }
    }
    if g.v.len() * levels.len().max(1) > 12000000 {
        return Err("Grid work limit".into());
    }
    Ok(levels)
}
fn stitch(edges: &[Edge], points: &HashMap<usize, Point>, closed: bool) -> Result<Paths, String> {
    let mut adj: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut order = vec![];
    for (i, &[a, b]) in edges.iter().enumerate() {
        if a != b {
            for k in [a, b] {
                adj.entry(k)
                    .or_insert_with(|| {
                        order.push(k);
                        vec![]
                    })
                    .push(i)
            }
        }
    }
    let mut used = vec![false; edges.len()];
    let mut out = vec![];
    for odd in [true, false] {
        for &start in &order {
            if adj[&start].is_empty() || odd && adj[&start].len().is_multiple_of(2) {
                continue;
            }
            let mut p = start;
            let mut stack = vec![];
            let mut at: HashMap<usize, usize> = HashMap::new();
            loop {
                if let Some(&old) = at.get(&p) {
                    if stack.len() - old >= 3 {
                        let mut path: Vec<_> = stack[old..].iter().map(|k| points[k]).collect();
                        path.push(points[&p]);
                        out.push(path)
                    }
                    while stack.len() > old {
                        at.remove(&stack.pop().unwrap());
                    }
                }
                at.insert(p, stack.len());
                stack.push(p);
                let list = adj.get_mut(&p).unwrap();
                while list.last().is_some_and(|&i| used[i]) {
                    list.pop();
                }
                let Some(k) = list.pop() else { break };
                used[k] = true;
                let [a, b] = edges[k];
                p = if p == a { b } else { a };
            }
            if stack.len() > 1 {
                if closed {
                    return Err("Open band".into());
                }
                out.push(stack.iter().map(|k| points[k]).collect())
            }
        }
    }
    Ok(out)
}
struct Mesh<'a> {
    g: Grid<'a>,
    points: HashMap<usize, Point>,
    levels: Vec<f64>,
    edges: Vec<Vec<Edge>>,
    valid: Vec<bool>,
    size: usize,
}
impl Mesh<'_> {
    fn node(&mut self, i: usize) -> usize {
        let w = self.g.x.len();
        self.points
            .entry(i)
            .or_insert([self.g.x[i % w], self.g.y[i / w]]);
        i
    }
    fn cross(&mut self, i: usize, j: usize, k: usize) -> usize {
        let t = self.levels[k];
        let a = self.g.v[i].unwrap();
        let b = self.g.v[j].unwrap();
        if a == t {
            return self.node(i);
        }
        if b == t {
            return self.node(j);
        }
        let Grid { x, y, v } = self.g;
        let n = v.len();
        let w = x.len();
        let id = n + 2 * (n * k + i) + usize::from(j != i + 1);
        self.points.entry(id).or_insert_with(|| {
            let f = (t - a) / (b - a);
            let u = i % w;
            let r = i / w;
            [x[u] + (x[j % w] - x[u]) * f, y[r] + (y[j / w] - y[r]) * f]
        });
        id
    }
    fn extract(&mut self) -> Result<(), String> {
        let w = self.g.x.len();
        let v = self.g.v;
        for i in 0..v.len() - w {
            if i % w == w - 1 {
                continue;
            }
            let (Some(a), Some(b), Some(c), Some(d)) = (v[i], v[i + 1], v[i + w + 1], v[i + w])
            else {
                continue;
            };
            self.valid[i] = true;
            for k in 0..self.levels.len() {
                let t = self.levels[k];
                if (a >= t) == (b >= t) && (a >= t) == (c >= t) && (a >= t) == (d >= t) {
                    continue;
                }
                let mut cut = Vec::with_capacity(4);
                if (a >= t) != (b >= t) {
                    cut.push(self.cross(i, i + 1, k))
                }
                if (b >= t) != (c >= t) {
                    cut.push(self.cross(i + 1, i + 1 + w, k))
                }
                if (d >= t) != (c >= t) {
                    cut.push(self.cross(i + w, i + 1 + w, k))
                }
                if (a >= t) != (d >= t) {
                    cut.push(self.cross(i, i + w, k))
                }
                if cut.len() == 4 {
                    let s = (a - t)
                        .abs()
                        .max((b - t).abs())
                        .max((c - t).abs())
                        .max((d - t).abs());
                    if ((a - t) / s) * ((c - t) / s) < ((b - t) / s) * ((d - t) / s) {
                        cut.rotate_left(1)
                    }
                    self.edges[k].push([cut[2], cut[3]])
                }
                self.edges[k].push([cut[0], cut[1]]);
                self.size += cut.len() / 2;
                if self.size > LIMIT {
                    return Err("Contour segment limit".into());
                }
            }
        }
        Ok(())
    }
}
pub fn contours(g: Grid, o: &Spec) -> Result<Geometry, String> {
    let levels = prepare(&g, o)?;
    let mut m = Mesh {
        edges: vec![vec![]; levels.len()],
        points: HashMap::new(),
        valid: vec![false; g.v.len()],
        g,
        levels,
        size: 0,
    };
    m.extract()?;
    let lines = m
        .edges
        .iter()
        .map(|e| stitch(e, &m.points, false))
        .collect::<Result<_, _>>()?;
    let bands = if o.filled { m.polygons()? } else { vec![] };
    Ok(Geometry {
        levels: m.levels,
        lines,
        bands,
    })
}

#[test]
fn scientific_fields() {
    let v: serde_json::Value = serde_json::from_str(include_str!("scientific.json")).unwrap();
    for row in v["fields"].as_array().unwrap() {
        let (x, y, z, t, want): (Vec<f64>, Vec<f64>, Vec<Option<f64>>, f64, Paths) =
            serde_json::from_value(row.clone()).unwrap();
        let o = Spec {
            levels: Some(vec![t]),
            ..Spec::default()
        };
        let geo = contours(
            Grid {
                x: &x,
                y: &y,
                v: &z,
            },
            &o,
        )
        .unwrap();
        assert_eq!(geo.lines[0], want);
    }
}

impl Mesh<'_> {
    fn boundary(&mut self, i: usize, j: usize, rings: &mut [Vec<Edge>]) -> Result<(), String> {
        let a = self.g.v[i].unwrap();
        let b = self.g.v[j].unwrap();
        let mut k = self.levels.partition_point(|&t| t <= a.min(b));
        let mut p = self.node(if a <= b { i } else { j });
        while k < self.levels.len() && self.levels[k] <= a.max(b) {
            let q = self.cross(i, j, k);
            rings[k].push([p, q]);
            p = q;
            self.size += 1;
            k += 1;
        }
        rings[k].push([p, self.node(if a <= b { j } else { i })]);
        self.size += 1;
        if self.size > LIMIT {
            return Err("Band segment limit".into());
        }
        Ok(())
    }
    // Interior grid edges never enter the graph, only shared level cuts and exposed intervals.
    fn polygons(&mut self) -> Result<Vec<Paths>, String> {
        let w = self.g.x.len();
        let mut rings = vec![vec![]; self.levels.len() + 1];
        for (k, e) in self.edges.iter().enumerate() {
            rings[k].extend_from_slice(e);
            rings[k + 1].extend_from_slice(e);
        }
        for i in 0..self.valid.len() {
            if !self.valid[i] {
                continue;
            }
            if i < w || !self.valid[i - w] {
                self.boundary(i, i + 1, &mut rings)?
            }
            if !self.valid[i + 1] {
                self.boundary(i + 1, i + 1 + w, &mut rings)?
            }
            if !self.valid[i + w] {
                self.boundary(i + w, i + w + 1, &mut rings)?
            }
            if i == 0 || !self.valid[i - 1] {
                self.boundary(i, i + w, &mut rings)?
            }
        }
        rings
            .iter()
            .map(|e| stitch(e, &self.points, true))
            .collect()
    }
}

#[test]
fn scientific_rings() {
    let x: Vec<_> = (-6..=6).map(f64::from).collect();
    let mut v: Vec<_> = x
        .iter()
        .flat_map(|b| x.iter().map(move |a| Some(a * a + b * b)))
        .collect();
    for mask in [false, true] {
        if mask {
            v[84] = None
        }
        let o = Spec {
            filled: true,
            levels: Some(vec![3.5, 8.5]),
            ..Spec::default()
        };
        let geo = contours(
            Grid {
                x: &x,
                y: &x,
                v: &v,
            },
            &o,
        )
        .unwrap();
        assert_eq!(
            geo.bands.iter().map(Vec::len).collect::<Vec<_>>(),
            [if mask { 2 } else { 1 }, 2, 2]
        );
        assert!(geo.bands.iter().flatten().all(|p| p.first() == p.last()));
    }
}
