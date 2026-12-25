use super::{session::*, *};
impl Session {
    pub(crate) fn recurrence(
        &mut self,
        r: &V,
        parents: &[&Columns],
        p: &Map<f64>,
        b: &mut Budget,
        prior: Option<&Columns>,
    ) -> Result<Columns> {
        let s = &r["source"];
        keys(
            s,
            "kind language languageVersion parameters expression initial count input",
        )?;
        let n = size(&s["count"], b.max)?;
        b.reserve(n)?;
        let initial = list(&s["initial"])?;
        let m = initial.len();
        require(m > 0 && m <= 16 && m <= n, "INITIAL")?;
        let mut names = vec!["n".to_string()];
        names.extend((1..=m).map(|i| format!("prev{i}")));
        require(
            text(&s["expression"])?
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .any(|k| k == names[m]),
            "INITIAL",
        )?;
        require(
            !p.keys().chain(bindings(&s["parameters"])?.keys()).any(|k| {
                k.strip_prefix("prev")
                    .is_some_and(|x| !x.is_empty() && x.bytes().all(|c| c.is_ascii_digit()))
            }),
            "BINDING",
        )?;
        if let Some(input) = parents.first() {
            require(
                input.shape.is_none()
                    && input.x.len() >= n
                    && input.x[..n].iter().enumerate().all(|(i, &x)| x == i as f64),
                "GRID",
            )?;
            names.push("u".into())
        }
        let mut f = self.formula(s, names, p)?;
        let mut out = Columns::default();
        let start = prior.map_or(0, |r| r.x.len().min(n));
        b.charge(n - start.max(m), f.cost() + m, 1)?;
        if let Some(old) = prior {
            out.x.extend_from_slice(&old.x[..start]);
            out.y.extend_from_slice(&old.y[..start]);
            out.argument.extend_from_slice(&old.argument[..start]);
            out.mask.extend_from_slice(&old.mask[..start]);
        }
        for i in start..n {
            if i % 128 == 0 {
                b.check()?
            }
            let t = i as f64;
            let y = if let Some(value) = initial.get(i) {
                num(value)?
            } else {
                f.slots[0] = t;
                let mut ok = true;
                for j in 1..=m {
                    ok &= out.mask[i - j] == 0;
                    f.slots[j] = out.y[i - j]
                }
                if let Some(input) = parents.first() {
                    ok &= input.mask[i] == 0;
                    f.slots[m + 1] = input.y[i]
                }
                if ok {
                    f.y.evaluate(&f.slots).unwrap_or(f64::NAN)
                } else {
                    f64::NAN
                }
            };
            out.push(t, t, y, r["errors"] == "strict")?
        }
        Ok(out)
    }
}
