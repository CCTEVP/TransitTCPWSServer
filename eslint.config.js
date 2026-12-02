const js = require("@eslint/js");
const globals = require("globals");

module.exports = [
  js.configs.recommended,
  {
    // Server, tests, probe scripts and this config run on Node (CommonJS).
    files: [
      "src/**/*.js",
      "test/**/*.js",
      "scripts/**/*.js",
      "launcher/*.js",
      "clients/server.js",
      "eslint.config.js",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: globals.node,
    },
  },
  {
    // Displays, standalone clients and the control panel page are plain browser scripts.
    files: ["public/**/*.js", "clients/v*/**/*.js", "launcher/public/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: globals.browser,
    },
  },
  {
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
];
