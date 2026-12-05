-- Drain or stop the Node workers before bringing the legacy scheduler back.
select cron.unschedule(jobid)
from cron.job
where jobname in ('burnrate-expiry', 'burnrate-website', 'burnrate-runway', 'burnrate-forecast', 'burnrate-billing', 'burnrate-edge-issue', 'burnrate-edge-dispatch');
