use fastplotcompute_core::compile;
use serde_json::Value;
#[test]
fn shared_vectors() {
    let f: Value = serde_json::from_str(include_str!("../spec/fixtures.json")).unwrap();
    for v in f["values"].as_array().unwrap() {
        let a = compile(v[0].as_str().unwrap(), &["x".into()]).unwrap();
        assert!((a.evaluate(&[0.]).unwrap() - v[1].as_f64().unwrap()).abs() < 1e-13)
    }
    for v in f["errors"].as_array().unwrap() {
        let a = compile(v[0].as_str().unwrap(), &["x".into()])
            .err()
            .unwrap();
        assert_eq!(a["code"], v[1]);
        assert_eq!(a["start"], v[2]);
    }
}
#[test]
fn bounded() {
    for s in [
        "-".repeat(513),
        "(".repeat(200),
        "a".repeat(65),
        "2^".repeat(60),
        "x[0]".into(),
        "if(false,z,3)".into(),
    ] {
        assert!(compile(&s, &[]).is_err())
    }
    for s in [
        "sqrt(-1)",
        "exp(900)-exp(900)",
        "atan2(0,0)",
        "0^-1",
        "clamp(0,1,-1)",
    ] {
        assert_eq!(compile(s, &[]).unwrap().evaluate(&[]), None)
    }
}
#[test]
fn existing_recipes() {
    let docs: Value = serde_json::from_str(include_str!("../examples/sources.json")).unwrap();
    let mut sess = fastplotcompute_core::Session::default();
    for (k, d) in docs.as_object().unwrap() {
        let r = sess
            .resolve(d, false)
            .unwrap_or_else(|e| panic!("{k}: {e}"));
        assert!(r.series.iter().all(|s| !s.limited), "{k}");
        assert!(sess.resolve(d, false).unwrap().changed.is_empty());
    }
}
#[test]
fn fields() {
    let mut s = fastplotcompute_core::Session::default();
    let mut d = serde_json::json!({"sources":[{"id":"a","source":{"kind":"scalarField","expression":"x*x+y*y","language":"fpel","languageVersion":1,"grid":{"x":[-1,0,1],"y":[-1,0,2]}}},{"id":"b","source":{"kind":"scalarField","sources":{"v":"a"},"expression":"1/v","language":"fpel","languageVersion":1}}]});
    let r = s.resolve(&d, false).unwrap();
    assert_eq!(r.series[1].mask[4], 1);
    assert_eq!(r.series[1].y[8], 0.2);
    d["sources"][0]["source"]["grid"]["x"] =
        serde_json::json!({"count":18446744073709551615_u64,"domain":[0,1]});
    assert!(s.resolve(&d, false).is_err())
}
#[test]
fn implicit() {
    let mut s = fastplotcompute_core::Session::default();
    let d = serde_json::json!({"sources":[{"id":"a","source":{"kind":"implicit","expression":"x*x+y*y","level":1,"language":"fpel","languageVersion":1,"grid":{"x":{"domain":[-2,2],"count":80},"y":{"domain":[-2,2],"count":80}}}}]});
    let r = s.resolve(&d, false).unwrap();
    let a = &r.series[0];
    assert_eq!(a.components.len(), 1);
    assert_eq!(a.x.first(), a.x.last());
    assert!(a
        .x
        .iter()
        .zip(&a.y)
        .all(|(&x, &y)| (x * x + y * y - 1.).abs() < 0.001));
}
#[test]
fn tails() {
    let mut s = fastplotcompute_core::Session::default();
    let mut d = serde_json::json!({"sources":[{"id":"a","source":{"kind":"recurrence","expression":"prev1+prev2","initial":[0,1],"count":10,"language":"fpel","languageVersion":1}}]});
    assert_eq!(s.resolve(&d, false).unwrap().series[0].y[9], 34.);
    d["sources"][0]["source"]["count"] = 12.into();
    assert_eq!(s.resolve(&d, false).unwrap().calls, 2);
    d["sources"][0]["source"]["initial"][0] = 1.into();
    assert_eq!(s.resolve(&d, false).unwrap().calls, 10);
}

#[test]
fn seeded_malformed_plans_recover() {
    let mut seed = 31529u32;
    let mut sess = fastplotcompute_core::Session::default();
    for _ in 0..500 {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let n = seed % 16 + 1;
        let _ = compile(
            &format!("sin({seed})+x{}@", ")".repeat(n as usize)),
            &["x".into()],
        );
        let mut rows = vec![serde_json::json!({"id":"s0","data":[{"x":0,"y":1}]})];
        for i in 1..n {
            rows.push(serde_json::json!({"id":format!("s{i}"),"source":{"kind":"transform","operator":"cumulative","input":format!("s{}",seed%i)}}))
        }
        let mut d = serde_json::json!({"sources":rows});
        let _ = sess.resolve(&d, false);
        d["sources"][0] = serde_json::json!({"id":"s0","source":{"kind":"transform","operator":"cumulative","input":"s0"}});
        assert!(sess.resolve(&d, false).is_err());
    }
}
