import { billingWebhookRelay } from './relay.js';

const productionProject = 'https://ynjkzoyfbbpjykurfufe.supabase.co';
const projectOrigin = Deno.env.get('SUPABASE_URL');

Deno.serve(billingWebhookRelay((name: string) => {
  if (projectOrigin === productionProject) {
    if (name === 'BURNRATE_WEBHOOK_ORIGIN') return productionProject;
    if (name === 'BURNRATE_WEBHOOK_RECEIVER') return 'burnrate-web-api';
  }
  return Deno.env.get(name);
}));
