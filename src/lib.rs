//! Independent, bounded FPEL runtime. No chart engine, host calls or dynamic code.
use serde_json::{json, Value as V};
pub type Result<T> = std::result::Result<T, V>;
fn error(code: &str) -> V {
    json!({"code":code,"message":code,"start":0,"end":0,"sourceId":"","path":""})
}
fn require(valid: bool, code: &str) -> Result<()> {
    if valid {
        Ok(())
    } else {
        Err(error(code))
    }
}
mod expression;
pub use expression::{compile, Expression};
mod adaptive;
mod series;
mod session;
pub use session::{Columns, Session, Snapshot};
mod bridge;
mod field;
mod geometry;
mod implicit;
mod recurrence;
