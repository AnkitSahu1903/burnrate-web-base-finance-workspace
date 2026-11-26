import { Brand } from '../ui.jsx';

const supportEmail = 'ankitsahu1936@gmail.com';

export function PrivacyPage() {
  return <div className="billing-shell">
    <header><Brand /></header>
    <main>
      <article className="panel billing-card">
        <h1>BurnRate Privacy Policy</h1>
        <p>BurnRate helps organizations record transactions, reconcile cash balances, and forecast runway. This policy describes the information used by the BurnRate website and mobile apps.</p>
        <h2>Information we use</h2>
        <p>We use your name, email, password or chosen sign-in provider, and any phone number or photo you provide to manage your account, sign-in, and team access. Passwords are stored as hashes. We use organization details, transactions, cash balances, and workspace settings to provide reports, forecasts, and alerts.</p>
        <p>When you import a bank statement, BurnRate reads the source file and any PDF password on your device. BurnRate sends transaction data to the service when you save your import. Exported reports can contain workspace financial data. If you share an export, you choose which app receives it.</p>
        <h2>Service providers and workspace access</h2>
        <p>We use hosting and database providers to operate the service and Resend to deliver account and workspace emails. Payment processors handle web checkout and provide BurnRate with subscription and payment status. Google receives information when you choose to use Google sign-in or connect a Google Workspace integration. Workspace members can see records according to their assigned roles.</p>
        <h2>Retention and account requests</h2>
        <p>BurnRate keeps workspace records and account information to provide the service. Sign-in sessions expire, and you can sign out to revoke the current session. To request access, a correction, or deletion of your account information, contact BurnRate from the email address on your account. Shared workspace records and information needed for billing or legal obligations may need to be retained.</p>
        <h2 id="contact">Contact BurnRate</h2>
        <p>Email <a className="text-link" href={`mailto:${supportEmail}?subject=BurnRate%20privacy%20or%20account%20request`}>{supportEmail}</a> for privacy requests or account support. Include your workspace name and describe your request. Keep passwords and bank statements out of the email.</p>
      </article>
    </main>
  </div>;
}
