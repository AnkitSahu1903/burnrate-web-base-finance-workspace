const incidentDescriptions = {
  'http-502': {
    description: 'A service BurnRate contacted returned an error or an unusable response.',
    followUp: 'Use the request ID and time below to identify the service in the logs and check whether the request succeeded on a retry.',
  },
  '57p01': {
    description: 'PostgreSQL ended the connection while this operation was running.',
    followUp: 'Check the database logs for the disconnect and verify that the next run completed.',
  },
  'email_delivery_failed': {
    description: 'BurnRate could not send an email for this request.',
    followUp: 'Check email delivery records for the outcome before trying to send it again.',
  },
  'enquiry-email-failed': {
    description: 'The contact enquiry was saved, but its notification email could not be sent.',
    followUp: 'Check the enquiry inbox and review email delivery.',
  },
};

export const incidentStatusLabels = {
  open: 'Needs review',
  acknowledged: 'In review',
  resolved: 'Resolved',
};

export const incidentPriorityLabels = {
  high: 'High priority',
  medium: 'Medium priority',
  low: 'Low priority',
};

export function describeIncident({ area, code, title }) {
  const error = code?.toLowerCase();
  const headline = area === 'Integrations' && error === 'http-502' ? 'Connected service request failed' :
    area === 'Billing worker' && title === 'Billing worker cycle failed' ? 'Scheduled billing run stopped early' : title;
  const details = Object.hasOwn(incidentDescriptions, error) ? incidentDescriptions[error] : null;
  return { headline: headline || 'Service issue recorded', ...details };
}

const incidentDateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const incidentTime = (value) => value ? incidentDateTime.format(new Date(value)) : '—';
