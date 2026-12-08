import { ShieldCheck } from 'lucide-react';
import { Brand } from '../ui.jsx';

export function LoginArtwork() {
  return <aside className="ops-login-brand">
    <a href="/"><Brand /></a>
    <div className="ops-login-copy">
      <ShieldCheck size={28} strokeWidth={1.7} aria-hidden="true" />
      <h1>BurnRate operations</h1>
      <p>Invite-only access for customer operations, billing, and the BurnRate website.</p>
    </div>
  </aside>;
}
