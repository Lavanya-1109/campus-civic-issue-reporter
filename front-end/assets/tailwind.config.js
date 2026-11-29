// Design tokens for every Civic Issue Reporter page. Must be loaded AFTER
// the Tailwind CDN script (it assigns to the global `tailwind` that script
// defines) -- loading it first throws "tailwind is not defined" and the
// whole theme silently falls back to Tailwind defaults.
tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Red + white: one campus red for brand and actions, neutral greys
        // for everything else. No secondary hues.
        primary: '#1c1917',
        'primary-container': '#292524',
        secondary: '#c8102e',
        'secondary-container': '#a50d26',
        'secondary-fixed': '#fdecee',
        'secondary-fixed-dim': '#f5c2c9',
        accent: '#a50d26',
        'accent-soft': '#fdecee',
        surface: '#fafafa',
        'surface-container-lowest': '#ffffff',
        'surface-container-low': '#f5f5f4',
        'surface-container': '#efeeed',
        'surface-container-high': '#e7e5e4',
        'surface-container-highest': '#d6d3d1',
        'surface-variant': '#e7e5e4',
        'on-primary': '#ffffff',
        'on-secondary': '#ffffff',
        'on-secondary-fixed': '#7f0a1d',
        'on-surface': '#1c1917',
        'on-surface-variant': '#57534e',
        outline: '#78716c',
        'outline-variant': '#e7e5e4',
        error: '#b91c1c',
        'error-container': '#fee2e2',
      },
      borderRadius: { DEFAULT: '0.5rem', lg: '0.875rem', xl: '1.25rem', '2xl': '1.75rem', full: '9999px' },
      // Pages use font-<scale> alongside text-<scale> (e.g. "text-title-md
      // font-title-md"), so every scale step needs a matching family here.
      fontFamily: {
        headline: ['Manrope', 'system-ui', 'sans-serif'],
        body: ['"Public Sans"', 'system-ui', 'sans-serif'],
        'display-sm': ['Manrope', 'system-ui', 'sans-serif'],
        'headline-md': ['Manrope', 'system-ui', 'sans-serif'],
        'headline-sm': ['Manrope', 'system-ui', 'sans-serif'],
        'title-md': ['Manrope', 'system-ui', 'sans-serif'],
        'body-md': ['"Public Sans"', 'system-ui', 'sans-serif'],
        'body-sm': ['"Public Sans"', 'system-ui', 'sans-serif'],
        'label-md': ['"Public Sans"', 'system-ui', 'sans-serif'],
        'label-sm': ['"Public Sans"', 'system-ui', 'sans-serif'],
        'code-sm': ['"Public Sans"', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        'label-sm': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.01em' }],
        'label-md': ['0.8125rem', { lineHeight: '1.125rem' }],
        'body-sm': ['0.8125rem', { lineHeight: '1.25rem' }],
        'body-md': ['0.9375rem', { lineHeight: '1.5rem' }],
        'title-md': ['1.0625rem', { lineHeight: '1.5rem', fontWeight: '700' }],
        'headline-sm': ['1.1875rem', { lineHeight: '1.625rem', fontWeight: '700' }],
        'headline-md': ['1.625rem', { lineHeight: '2.125rem', fontWeight: '800', letterSpacing: '-0.01em' }],
        'display-sm': ['2.25rem', { lineHeight: '2.625rem', fontWeight: '800', letterSpacing: '-0.02em' }],
      },
      boxShadow: {
        card: '0 1px 2px rgb(15 23 42 / 0.04), 0 6px 20px -6px rgb(28 25 23 / 0.08)',
        lift: '0 2px 4px rgb(15 23 42 / 0.05), 0 18px 40px -12px rgb(200 16 46 / 0.22)',
        hero: '0 20px 44px -24px rgb(165 13 38 / 0.45)',
      },
    },
  },
};
