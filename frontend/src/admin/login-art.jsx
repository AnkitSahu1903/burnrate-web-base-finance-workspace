import { ShieldCheck } from 'lucide-react';
import { Brand } from '../ui.jsx';

export function LoginArtwork() {
  return <aside className="ops-login-brand">
    <a href="/" aria-label="BurnRate home"><Brand /></a>
    <section className="ops-login-copy" aria-labelledby="ops-login-brand-title">
      <h2 id="ops-login-brand-title">BurnRate Admin</h2>
      <p>Manage customer accounts, billing, and the BurnRate website in one workspace.</p>
    </section>
    <figure className="ops-login-emblem" aria-hidden="true">
      <i /><i /><i />
      <ShieldCheck size={64} strokeWidth={1.35} />
    </figure>
  </aside>;
}
