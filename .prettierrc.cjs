// The one format configuration for JavaScript, TypeScript, Astro, JSON and Markdown in the npm
// workspaces (ADR-0003, decision 11).
module.exports = {
  plugins: ['prettier-plugin-astro'],
  overrides: [
    {
      files: '*.astro',
      options: {
        parser: 'astro',
      },
    },
  ],
  semi: true,
  singleQuote: true,
  tabWidth: 2,
  trailingComma: 'es5',
  endOfLine: 'lf',
};
