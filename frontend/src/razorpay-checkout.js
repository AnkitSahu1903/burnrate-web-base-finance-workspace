let checkoutScript;

export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  checkoutScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    function fail() {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('Razorpay checkout could not load. Please try again.'));
    }
    const timeout = setTimeout(fail, 12_000);
    script.onerror = fail;
    script.onload = () => {
      if (!window.Razorpay) return fail();
      clearTimeout(timeout);
      resolve(window.Razorpay);
    };
    document.head.append(script);
  }).catch((error) => {
    checkoutScript = undefined;
    throw error;
  });
  return checkoutScript;
}

export function openRazorpay(Razorpay, order) {
  return new Promise((resolve) => {
    const checkout = new Razorpay({
      key: order.key_id,
      order_id: order.order_id,
      amount: order.amount,
      currency: order.currency,
      name: 'BurnRate',
      description: 'Subscription payment',
      redirect: false,
      handler: ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) =>
        resolve({ razorpay_order_id, razorpay_payment_id, razorpay_signature }),
      modal: { confirm_close: true, ondismiss: () => resolve(null) },
    });
    checkout.open();
  });
}
