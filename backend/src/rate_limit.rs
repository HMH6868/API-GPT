use std::time::Duration;
use tokio::sync::Mutex;
use tokio::time::Instant;

/// Global shared GCRA rate limiter coordinating ALL outgoing InfinityAPI Resell requests
/// across all HTTP routes and background reconciliation tasks.
#[derive(Debug)]
pub struct RateLimiter {
    rps: u32,
    interval: Duration,
    burst_tolerance: Duration,
    tat: Mutex<Instant>,
}

impl RateLimiter {
    pub fn new(rps: u32) -> Self {
        let effective_rps = rps.max(1);
        let interval = Duration::from_secs_f64(1.0 / f64::from(effective_rps));
        // Allow small burst up to min(rps, 120) requests before pacing smoothly.
        let burst = effective_rps.clamp(1, 120);
        let burst_tolerance = interval.saturating_mul(burst.saturating_sub(1));
        Self {
            rps: effective_rps,
            interval,
            burst_tolerance,
            tat: Mutex::new(Instant::now()),
        }
    }

    pub fn rps(&self) -> u32 {
        self.rps
    }

    /// Acquires permission to make one outgoing request, sleeping if required to honor `rps`.
    pub async fn acquire(&self) {
        let wait_duration = {
            let mut tat = self.tat.lock().await;
            let now = Instant::now();
            let earliest_allowed = tat.checked_sub(self.burst_tolerance).unwrap_or(now);
            if now >= *tat {
                *tat = now + self.interval;
                Duration::ZERO
            } else if now >= earliest_allowed {
                *tat += self.interval;
                Duration::ZERO
            } else {
                let wait = earliest_allowed.saturating_duration_since(now);
                *tat += self.interval;
                wait
            }
        };

        if !wait_duration.is_zero() {
            tokio::time::sleep(wait_duration).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_rate_limiter_enforces_rps() {
        let limiter = RateLimiter::new(20); // 50ms interval, burst=20
        let start = Instant::now();
        // Fire 23 requests: first 20 within burst, remaining 3 spaced by 50ms each (~150ms)
        for _ in 0..23 {
            limiter.acquire().await;
        }
        assert!(start.elapsed() >= Duration::from_millis(120));
    }
}
