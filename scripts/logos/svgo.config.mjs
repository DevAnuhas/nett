// Logo imports (scripts/logos/import.ts): optimise, and strip what svgProblems would refuse anyway.
const config = {
  multipass: true,
  plugins: ['preset-default', 'removeScripts', 'removeXlink', 'removeDimensions'],
};

export default config;
