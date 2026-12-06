import { billingWebhookRelay } from './relay.js';

Deno.serve(billingWebhookRelay((name: string) => Deno.env.get(name)));
