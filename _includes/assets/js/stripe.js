// Stripe Integration for Shopping Cart
const ADMIN_URL = 'https://admin.mmint.uk';
class StripeCheckout {
  constructor() {
    this.stripe = null;
    this.init();
  }

  async init() {
    // Load Stripe.js
    if (!window.Stripe) {
      await this.loadStripeScript();
    }
    
    // Initialize Stripe with publishable key
    // Note: In production, this should come from environment variables
    const publishableKey = this.getStripePublishableKey();
    if (publishableKey) {
      this.stripe = Stripe(publishableKey);
    } else {
      console.warn('Stripe publishable key not found. Checkout will not work.');
    }
  }

  loadStripeScript() {
    return new Promise((resolve, reject) => {
      if (window.Stripe) {
        resolve();
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/v3/';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  getStripePublishableKey() {
    // Try to get from meta tag first
    const metaTag = document.querySelector('meta[name="stripe-publishable-key"]');
    if (metaTag && metaTag.content && metaTag.content !== 'pk_test_add_your_key_here') {
      return metaTag.content;
    }
    
    // No fallback - key must be provided via environment variable
    console.error('Stripe publishable key not found in meta tag');
    return null;
  }

  async createCheckoutSession(cartItems) {
    // The admin (admin.mmint.uk) prices the basket, records the order, holds stock
    // for one-off pieces and returns a Stripe Checkout link. Its Stripe webhook then
    // marks the order paid and reduces stock.
    const items = cartItems.map((item) => ({
      productId: item.productId,
      id: item.id,
      quantity: item.quantity,
      variants: item.variants,
    }));

    // Unticked by default; only a ticked box counts as consent to marketing emails
    const optIn = document.getElementById('marketing-optin');
    const optedIn = Boolean(optIn && optIn.checked);

    let response = null;
    try {
      response = await fetch(`${ADMIN_URL}/api/shop/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, marketingOptIn: optedIn }),
      });
    } catch (networkError) {
      console.warn('Admin checkout unreachable, using the backup checkout:', networkError);
    }

    if (response && response.ok) {
      const data = await response.json();
      if (data && data.url) {
        window.location.href = data.url;
        return;
      }
    } else if (response && response.status === 400) {
      // A real problem with the basket (sold out, missing option...): tell the buyer
      let message = 'Please check your basket and try again.';
      try { message = (await response.json()).error || message; } catch (e) {}
      throw new Error(message);
    } else if (response) {
      console.warn('Admin checkout answered', response.status, '- using the backup checkout');
    }

    // Backup: the older Netlify checkout. Takes payment but does not record the
    // order in the admin, so it is only used if the admin is down.
    if (!this.stripe) {
      throw new Error('Checkout is unavailable right now. Please try again in a moment.');
    }
    const backup = await this.createCheckoutSessionOnBackend(cartItems);
    if (!backup.sessionId) throw new Error('Failed to create checkout session');
    const { error } = await this.stripe.redirectToCheckout({ sessionId: backup.sessionId });
    if (error) throw error;
  }

  async createCheckoutSessionOnBackend(cartItems) {
    console.log('Creating checkout session for:', JSON.stringify(cartItems, null, 2));
    
    try {
      const response = await fetch('/.netlify/functions/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          items: cartItems
        })
      });

      console.log('Response status:', response.status);
      console.log('Response headers:', response.headers);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('Error response text:', errorText);
        console.error('Response status:', response.status);

        // Common local-dev pitfall: Eleventy dev server doesn't run Netlify Functions.
        // If we got an HTML 404, give a clear hint.
        const looksLikeHtml = /<!doctype html|<html\b/i.test(errorText);
        if (response.status === 404 && looksLikeHtml) {
          throw new Error(
            'Netlify Function not found (404). If you are running the site with `npm run serve`, Netlify Functions will not run locally. Start the site with `netlify dev` so `/.netlify/functions/*` endpoints work.'
          );
        }
        
        // Try to parse as JSON, fallback to text
        let errorMessage;
        try {
          const errorData = JSON.parse(errorText);
          console.error('Parsed error data:', errorData);
          errorMessage = `${errorData.error || 'Unknown error'}`;
          if (errorData.message) errorMessage += ` - ${errorData.message}`;
          if (errorData.details) errorMessage += ` (${errorData.details})`;
          if (errorData.type) errorMessage += ` [${errorData.type}]`;
        } catch (parseError) {
          console.error('Failed to parse error response as JSON:', parseError);
          errorMessage = `Server error (${response.status}): ${errorText || response.statusText}`;
        }
        throw new Error(errorMessage);
      }

      const responseText = await response.text();
      console.log('Success response text:', responseText);
      
      // Try to parse the response as JSON
      try {
        const data = JSON.parse(responseText);
        console.log('Parsed response data:', data);
        return data;
      } catch (parseError) {
        console.error('Failed to parse JSON response:', parseError);
        console.error('Raw response text was:', responseText);

        const looksLikeHtml = /<!doctype html|<html\b/i.test(responseText);
        if (looksLikeHtml) {
          throw new Error(
            'Unexpected HTML response from checkout endpoint. This usually means Netlify Functions are not running locally. Use `netlify dev` instead of `npm run serve`.'
          );
        }
        throw new Error(`Invalid JSON response from server: ${responseText.substring(0, 200)}...`);
      }
    } catch (error) {
      console.error('Backend API error:', error);
      throw new Error(`Failed to create checkout session: ${error.message}`);
    }
  }

  async simulateCheckoutSession(cartItems) {
    // For development - simulate what the Netlify function would do
    console.log('Simulating checkout session creation...');
    
    // Validate items
    if (!cartItems || !Array.isArray(cartItems) || cartItems.length === 0) {
      throw new Error('No items provided');
    }

    // For now, redirect to a test Stripe checkout URL
    // In production, this would be replaced with the actual Netlify function
    const testSessionId = 'cs_test_' + Math.random().toString(36).substr(2, 9);
    
    // Simulate successful response
    return {
      sessionId: testSessionId
    };
  }

  async createCheckoutSessionOnBackendProduction(cartItems) {
    console.log('Creating checkout session for:', cartItems);
    
    try {
      const response = await fetch('/.netlify/functions/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          items: cartItems
        })
      });

      console.log('Response status:', response.status);
      console.log('Response headers:', response.headers);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('Error response text:', errorText);
        console.error('Response status:', response.status);
        
        // Try to parse as JSON, fallback to text
        let errorMessage;
        try {
          const errorData = JSON.parse(errorText);
          console.error('Parsed error data:', errorData);
          errorMessage = `${errorData.error || 'Unknown error'}`;
          if (errorData.message) errorMessage += ` - ${errorData.message}`;
          if (errorData.details) errorMessage += ` (${errorData.details})`;
          if (errorData.type) errorMessage += ` [${errorData.type}]`;
        } catch (parseError) {
          console.error('Failed to parse error response as JSON:', parseError);
          errorMessage = `Server error (${response.status}): ${errorText || response.statusText}`;
        }
        throw new Error(errorMessage);
      }

      const responseText = await response.text();
      console.log('Success response text:', responseText);
      
      // Try to parse the response as JSON
      try {
        const data = JSON.parse(responseText);
        console.log('Parsed response data:', data);
        return data;
      } catch (parseError) {
        console.error('Failed to parse JSON response:', parseError);
        console.error('Raw response text was:', responseText);
        throw new Error(`Invalid JSON response from server: ${responseText.substring(0, 200)}...`);
      }
    } catch (error) {
      console.error('Backend API error:', error);
      throw new Error(`Failed to create checkout session: ${error.message}`);
    }
  }

  // Alternative: Create payment directly (requires more setup)
  async createPaymentIntent(cartItems) {
    const total = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    
    // This would call your backend to create a PaymentIntent
    const response = await fetch('/api/create-payment-intent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: cartItems,
        amount: Math.round(total * 100) // Stripe uses cents
      })
    });

    return response.json();
  }

  // Handle successful payment
  handlePaymentSuccess(cartItems) {
    // Clear the cart
    if (window.cart) {
      window.cart.clearCart();
    }
    
    // Redirect to success page or show success message
    window.location.href = '/checkout-success/';
  }

  // Handle payment cancellation
  handlePaymentCancel() {
    // User cancelled payment, return them to cart
    console.log('Payment cancelled by user');
  }
}

// Initialize Stripe when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  window.stripeCheckout = new StripeCheckout();
});