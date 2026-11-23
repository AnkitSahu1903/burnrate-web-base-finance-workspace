import { CornerOrbits } from '../ui.jsx';

const contactEmail = 'ankitsahu1936@gmail.com';

export function ContactPage() {
  return <section className="landing-contact landing-dark" aria-labelledby="landing-contact-title">
    <div className="auth-ambient" aria-hidden="true" data-motion><CornerOrbits /></div>
    <div className="landing-wrap">
      <div className="landing-section-heading" data-reveal>
        <h1 className="landing-page-title" id="landing-contact-title">Contact Team <span className="landing-heading-accent">BurnRate</span></h1>
        <p>Send us your questions about BurnRate, share product feedback, or get help with your workspace.</p>
        <a className="landing-button" href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(contactEmail)}`} target="_blank" rel="noopener noreferrer">
          Contact Us
        </a>
      </div>
    </div>
  </section>;
}
