import { CornerOrbits } from '../ui.jsx';
import { plans } from './pricing.js';

const contactEmail = 'ankitsahu1936@gmail.com';

export function ContactPage() {
  const params = new URLSearchParams(window.location.search);
  const plan = plans.find(({ id }) => id === params.get('plan'));
  const billing = params.get('billing');
  const planEnquiry = plan && (billing === 'monthly' || billing === 'yearly');
  const emailParams = new URLSearchParams({ view: 'cm', fs: '1', to: contactEmail });
  if (planEnquiry) emailParams.set('su', `BurnRate ${plan.name} plan enquiry (${billing} billing)`);

  return <section className="landing-contact landing-dark" aria-labelledby="landing-contact-title">
    <div className="auth-ambient" aria-hidden="true" data-motion><CornerOrbits /></div>
    <div className="landing-wrap">
      <div className="landing-section-heading" data-reveal>
        <h1 className="landing-page-title" id="landing-contact-title">Contact Team <span className="landing-heading-accent">BurnRate</span></h1>
        <p>{planEnquiry ? `Ask us about the ${plan.name} plan and ${billing} billing.` : 'Send us your questions about BurnRate, share product feedback, or get help with your workspace.'}</p>
        <a className="landing-button" href={`https://mail.google.com/mail/?${emailParams}`} target="_blank" rel="noopener noreferrer">
          Contact Us
        </a>
      </div>
    </div>
  </section>;
}
