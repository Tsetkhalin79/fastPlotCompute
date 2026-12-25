//! Opaque monotonic IDs, invalidated on close. A caller must serialize all calls
//! for its own handle except cancel. Input is writable only up to requested size,
//! until run/resize/close. Output pointers are read-only through the next run
//! or close. No ownership crosses the ABI and Rust never dereferences host pointers.
use super::{session::bindings, *};
use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, LazyLock, Mutex,
};
#[derive(Default)]
struct State {
    engine: Session,
    input: Vec<u8>,
    metadata: Vec<u8>,
    data: Vec<Arc<Columns>>,
    batch: Vec<f64>,
}
struct Entry {
    state: Mutex<State>,
    cancel: Arc<AtomicBool>,
}
#[derive(Default)]
struct Entries {
    last: u32,
    items: BTreeMap<u32, Arc<Entry>>,
}
static SESSIONS: LazyLock<Mutex<Entries>> = LazyLock::new(Default::default);
fn with(id: u32, f: impl FnOnce(&mut State) -> usize) -> usize {
    catch_unwind(AssertUnwindSafe(|| {
        let entry = SESSIONS.lock().ok()?.items.get(&id)?.clone();
        let mut state = entry.state.try_lock().ok()?;
        Some(f(&mut state))
    }))
    .ok()
    .flatten()
    .unwrap_or_default()
}
#[no_mangle]
pub extern "C" fn fp_abi_version() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn fp_open() -> u32 {
    catch_unwind(|| {
        let mut all = SESSIONS.lock().ok()?;
        if all.items.len() >= 256 {
            return None;
        }
        let id = all.last.checked_add(1)?;
        all.last = id;
        let state = State::default();
        let cancel = state.engine.cancel.clone();
        all.items.insert(
            id,
            Arc::new(Entry {
                state: Mutex::new(state),
                cancel,
            }),
        );
        Some(id)
    })
    .ok()
    .flatten()
    .unwrap_or_default()
}
#[no_mangle]
pub extern "C" fn fp_close(id: u32) -> bool {
    catch_unwind(|| {
        SESSIONS
            .lock()
            .is_ok_and(|mut all| all.items.remove(&id).is_some())
    })
    .unwrap_or(false)
}
#[no_mangle]
pub extern "C" fn fp_cancel(id: u32) -> bool {
    catch_unwind(|| {
        SESSIONS.lock().is_ok_and(|all| {
            all.items.get(&id).is_some_and(|e| {
                e.cancel.store(true, Ordering::Relaxed);
                true
            })
        })
    })
    .unwrap_or(false)
}
#[no_mangle]
pub extern "C" fn fp_input(id: u32, len: usize) -> usize {
    with(id, |s| {
        if !(1..=2097216).contains(&len) {
            return 0;
        }
        s.input.resize(len, 0);
        s.input.as_mut_ptr() as usize
    })
}
#[no_mangle]
pub extern "C" fn fp_batch(id: u32, len: usize) -> usize {
    with(id, |s| {
        if !(1..=1000000).contains(&len) {
            return 0;
        }
        s.batch.resize(len, 0.);
        s.batch.as_mut_ptr() as usize
    })
}
#[no_mangle]
pub extern "C" fn fp_metadata(id: u32) -> usize {
    with(id, |s| {
        if s.metadata.is_empty() {
            0
        } else {
            s.metadata.as_ptr() as usize
        }
    })
}
#[no_mangle]
pub extern "C" fn fp_column(id: u32, index: usize, field: u32, len: usize) -> usize {
    with(id, |s| {
        let Some(c) = s.data.get(index) else { return 0 };
        if len == 0 || len != c.x.len() {
            return 0;
        }
        match field {
            0 => c.x.as_ptr() as usize,
            1 => c.y.as_ptr() as usize,
            2 => c.argument.as_ptr() as usize,
            3 => c.mask.as_ptr() as usize,
            _ => 0,
        }
    })
}
impl State {
    fn execute(&mut self) -> Result<V> {
        let q: V = serde_json::from_slice(&self.input).map_err(|_| error("JSON"))?;
        if q["op"] == "vectors" {
            let items = session::list(&q["items"])?;
            require(items.len() <= 1024, "LIMIT")?;
            return Ok(V::Array(items.iter().map(|v|{
 let eval=||->Result<V>{let p=bindings(&v["values"])?;let e=compile(session::text(&v["text"])?,&p.keys().cloned().collect::<Vec<_>>())?;
 Ok(json!({"value":e.evaluate(&p.values().copied().collect::<Vec<_>>()).ok_or_else(||error("EVALUATION"))?}))};eval().unwrap_or_else(|e|json!({"error":e}))}).collect()));
        }
        let snapshot = if q["op"] == "batch" {
            let n = session::size(&q["length"], 1000000)?;
            require(self.batch.len() == n, "BUFFER")?;
            let mut f = self
                .engine
                .curve(&q["source"], &bindings(&q["parameters"])?)?;
            require(n.saturating_mul(f.cost()) <= 128000000, "LIMIT")?;
            let mut col = Columns::default();
            for (i, &t) in self.batch.iter().enumerate() {
                if i % 128 == 0 {
                    require(!self.engine.cancel.load(Ordering::Relaxed), "CANCELLED")?
                }
                require(t.is_finite(), "NUMBER")?;
                let (x, y) = f.eval(t);
                col.push(t, x, y, false)?
            }
            Snapshot {
                series: vec![Arc::new(col)],
                order: vec!["batch".into()],
                changed: vec!["batch".into()],
                work: n * f.cost(),
                calls: n,
            }
        } else {
            require(q["op"] == "resolve", "OPERATION")?;
            self.engine.resolve(&q["document"], q["local"] == true)?
        };
        self.data = snapshot.series;
        let status = |limited| if limited { "LIMITED" } else { "OK" };
        let series:Vec<_>=self.data.iter().map(|c|json!({"level":c.level,"components":c.components,"shape":c.shape,"length":c.x.len(),"status":status(c.limited),"revision":c.revision,"dependencies":c.deps,"gaps":c.mask.iter().filter(|v|**v!=0).count()})).collect();
        Ok(
            json!({"series":series,"status":status(self.data.iter().any(|c|c.limited)),"revision":self.engine.revision,"compilations":self.engine.compilations,"order":snapshot.order,"recomputed":snapshot.changed,"work":snapshot.work,"evaluations":snapshot.calls,"bytes":self.data.iter().map(|c|c.x.len()*25).sum::<usize>()}),
        )
    }
}
#[no_mangle]
pub extern "C" fn fp_run(id: u32, len: usize) -> usize {
    with(id, |s| {
        s.data.clear();
        s.metadata.clear();
        if s.input.len() != len || len == 0 {
            return 0;
        }
        let v = catch_unwind(AssertUnwindSafe(|| s.execute()))
            .unwrap_or_else(|_| Err(error("INTERNAL")))
            .unwrap_or_else(|e| json!({"error":e}));
        s.engine.cancel.store(false, Ordering::Relaxed);
        s.metadata = v.to_string().into_bytes();
        s.metadata.len()
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lifecycle() {
        let h = fp_open();
        assert_ne!(h, 0);
        assert_eq!(fp_input(h, usize::MAX), 0);
        assert_eq!(fp_batch(h, 0), 0);
        assert_eq!(fp_input(0, 2), 0);
        assert_ne!(fp_input(h, 1), 0);
        assert_eq!(fp_run(h, 2), 0);
        assert!(fp_run(h, 1) > 0);
        assert_eq!(fp_column(h, 0, 0, 1), 0);
        assert!(fp_close(h));
        assert!(!fp_close(h));
        assert_eq!(fp_metadata(h), 0);
        assert_eq!(fp_run(h, 1), 0)
    }
}
