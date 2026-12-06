const name = 'DecisionForge';
const category = 'GST reconciliation & audit';
const tagline = 'Financial intelligence, reconciled';
const description = 'Reconcile purchase registers against GSTR-2B, investigate exceptions, and resolve discrepancies with evidence.';

export const brand = {
  name,
  shortName: 'DF',
  category,
  tagline,
  description,
  browserTitle: `${name} — ${tagline}`,
  publicUrl: 'https://decisionforge-eosin.vercel.app/',
  repositoryUrl: 'https://github.com/abhinavtiwary15/Decisionforge',
  logo: {
    favicon: '/favicon.png',
    socialImage: '/decisionforge-social.png',
    socialImageAlt: `${name} GST input tax credit reconciliation`,
  },
};
