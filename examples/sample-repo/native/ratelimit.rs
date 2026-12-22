use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy)]
pub struct Limit {
    pub capacity: u32,
    pub refill_every: Duration,
}

#[derive(Debug)]
struct Bucket {
    tokens: u32,
    updated: Instant,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Allow { remaining: u32 },
    Deny { retry_after: Duration },
}

pub struct RateLimiter {
    limit: Limit,
    buckets: Mutex<HashMap<String, Bucket>>,
}

impl RateLimiter {
    pub fn new(limit: Limit) -> Self {
        assert!(limit.capacity > 0, "capacity must be positive");
        Self {
            limit,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    pub fn check(&self, key: &str, now: Instant) -> Decision {
        let mut buckets = self.buckets.lock().expect("lock poisoned");
        let bucket = buckets.entry(key.to_owned()).or_insert(Bucket {
            tokens: self.limit.capacity,
            updated: now,
        });
        self.refill(bucket, now);
        if bucket.tokens == 0 {
            let waited = now.duration_since(bucket.updated);
            return Decision::Deny {
                retry_after: self.limit.refill_every.saturating_sub(waited),
            };
        }
        bucket.tokens -= 1;
        Decision::Allow {
            remaining: bucket.tokens,
        }
    }

    fn refill(&self, bucket: &mut Bucket, now: Instant) {
        let elapsed = now.duration_since(bucket.updated);
        let gained = (elapsed.as_nanos() / self.limit.refill_every.as_nanos().max(1)) as u32;
        if gained > 0 {
            bucket.tokens = bucket.tokens.saturating_add(gained).min(self.limit.capacity);
            bucket.updated = now;
        }
    }
}
