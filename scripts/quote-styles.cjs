// From the repository root, regenerate the shipped stylesheet after changing utility classes.
// npx --yes tailwindcss@3.4.17 -c scripts/quote-styles.cjs -o quotes-utilities.css --minify
module.exports = {
  content: ['./quotes.html', './*.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace']
      },
      colors: {
        glasspro: {
          obsidian: '#06101E', navy: '#0B1F3A', slate: '#1e293b',
          red: '#dc2626', darkred: '#991b1b', accent: '#ef4444', light: '#f4f7fb'
        }
      }
    }
  }
};
