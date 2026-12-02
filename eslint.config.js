const js = require("@eslint/js");
const globals = require("globals");

module.exports = [
  js.configs.recommended,
  {
    // Server, tests, probe scripts and this config run on Node (CommonJS).
    files: [
      "server/*.js",
      "test/**/*.js",
      "tools/**/*.js",
      "deploy/**/*.js",
      "control-panel/*.js",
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
    files: ["server/public/**/*.js", "shared/**/*.js", "clients/v*/**/*.js", "control-panel/public/**/*.js"],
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
