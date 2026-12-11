module.exports = {
  STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY || '',
  // The code from Meta Business Settings > Brand safety > Domains > "Meta-tag verification"
  // (just the content="..." value). Set it in Netlify > Site configuration > Environment variables.
  META_DOMAIN_VERIFICATION: process.env.META_DOMAIN_VERIFICATION || '8wkaqmexixezq1qasc4zt0jkn4nwr8'
};
