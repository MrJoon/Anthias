# Add a coding CLI

1. Register the executable and fixed arguments in [index.js](index.js). Use argv arrays without shell interpolation. Keep chat and explanations read-only. Add Windows executable resolution to ../platform.js and a simulated path test.
2. Add non-generative sign-in detection to ../providers.js. A model check must require an explicit connection test. Never return CLI account data to the browser.
3. Add model and effort choices to ../public/planner.js and ../catalog.js. Parse output, partial failures and available usage in ../usage.js. Missing usage stays unknown.
4. Only add verified provider quota readings in ../quota.js. Do not mix uncalibrated units into the paired comparison. Test routing exclusions and fallback in ../release.test.js.
5. Use mock output fixtures, a temporary project and one minimal real-account check if available. Document version, scope and known limitations. Design tools use ../design.js separately.

This is a source-level interface. No downloaded third-party code is loaded automatically.
