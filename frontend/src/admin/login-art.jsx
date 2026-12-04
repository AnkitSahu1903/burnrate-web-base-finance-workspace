import { ChartNoAxesCombined, KeyRound, ShieldCheck } from 'lucide-react';
import { Brand } from '../ui.jsx';

export function LoginArtwork() {
  return <aside className="ops-login-brand">
    <a href="/"><Brand /></a>
    <div className="ops-login-orbit" aria-hidden="true">
      <div className="ops-orbit-field" />
      <div className="ops-orbit-ring inner"><i /></div>
      <div className="ops-orbit-ring middle"><i /><i /></div>
      <div className="ops-orbit-ring outer"><i /><i /></div>
      <div className="ops-orbit-mark"><span>R</span></div>
      <span className="ops-orbit-token ops-orbit-shield"><ShieldCheck size={22} /></span>
      <span className="ops-orbit-token ops-orbit-key"><KeyRound size={20} /></span>
      <span className="ops-orbit-token ops-orbit-chart"><ChartNoAxesCombined size={24} /></span>
    </div>
    <div className="ops-login-copy"><h1>BurnRate operations</h1><p>Invite-only access for customer operations, billing, and the BurnRate website.</p></div>
  </aside>;
}
