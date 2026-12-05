-- Replace the enqueue-only expiry job after the previous scheduler drains.
-- This changes no other job and can be reversed by rerunning enable-cron.sql.
select cron.schedule('burnrate-expiry', '* * * * *', 'select burnrate.expire_records()');
