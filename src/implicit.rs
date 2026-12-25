use super::{geometry::*, session::*, *};
impl Session {
    pub(crate) fn implicit(
        &mut self,
        s: &V,
        parents: &[&Columns],
        p: &Map<f64>,
        strict: bool,
        b: &mut Budget,
    ) -> Result<Columns> {
        keys(
            s,
            "kind grid expression level language languageVersion parameters",
        )?;
        let level = num(&s["level"])?;
        let mut spec = s.clone();
        spec.as_object_mut().unwrap().remove("level");
        spec["kind"] = "scalarField".into();
        let r = self.field(&spec, parents, p, strict, b)?;
        let [nx, ny] = r.shape.unwrap();
        b.charge(nx * ny, 4, 0)?;
        let mut out = Columns {
            level: Some(level),
            ..Default::default()
        };
        if r.mask.iter().all(|v| *v != 0) {
            return Ok(out);
        }
        let y: Vec<_> = r.argument.iter().step_by(nx).copied().collect();
        let v: Vec<_> =
            r.y.iter()
                .zip(&r.mask)
                .map(|(&z, &m)| (m == 0).then_some(z))
                .collect();
        let geo = contours(
            Grid {
                x: &r.x[..nx],
                y: &y,
                v: &v,
            },
            &Spec {
                levels: Some(vec![level]),
                ..Default::default()
            },
        )
        .map_err(|_| error("GRID"))?;
        for path in &geo.lines[0] {
            b.reserve(path.len() + usize::from(!out.x.is_empty()))?;
            if !out.x.is_empty() {
                out.push(level, path[0][0], f64::NAN, false)?
            }
            out.components.push(path.len());
            for &[x, y] in path {
                out.push(level, x, y, true)?
            }
        }
        Ok(out)
    }
}
