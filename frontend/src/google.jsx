export const googleMessages = {
  'google-failed': 'Google sign-in couldn’t be completed. Please try again.',
  'google-cancelled': 'Google sign-in was cancelled.',
  'google-pending': 'Finish email verification or accept your team invitation, then connect Google from your profile.',
  'google-link': 'Sign in with your BurnRate password and connect Google from your profile.',
  'google-verify': 'Create a workspace with email first, then connect this Google account from your profile.',
  'google-email': 'Choose the Google account that matches your BurnRate email.',
  'google-in-use': 'This Google account is already connected to another profile.',
};

export function GoogleButton({ children, className = '', ...props }) {
  return <button type="button" className={`button secondary google-button ${className}`} {...props}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
      <path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.65-.33-3.92H24v7.42h11.03a9.44 9.44 0 0 1-4.09 6.2v5.17h6.62c3.86-3.56 6.05-8.79 6.05-14.87Z" />
      <path fill="#34A853" d="M24 44c5.4 0 9.93-1.79 13.56-4.67l-6.62-5.17c-1.82 1.22-4.15 1.94-6.94 1.94-5.22 0-9.65-3.53-11.24-8.28H5.93v5.33A20 20 0 0 0 24 44Z" />
      <path fill="#FBBC05" d="M12.76 27.82a12.01 12.01 0 0 1 0-7.64v-5.33H5.93a20.03 20.03 0 0 0 0 18.3l6.83-5.33Z" />
      <path fill="#EA4335" d="M24 11.9c3.01 0 5.71 1.03 7.84 3.05l5.87-5.87A19.24 19.24 0 0 0 24 4 20 20 0 0 0 5.93 14.85l6.83 5.33C14.35 15.43 18.78 11.9 24 11.9Z" />
    </svg>
    {children}
  </button>;
}
