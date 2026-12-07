export default {
  testEnvironment: "node",
  testMatch: ["**/tests/**/*.test.js"],
  setupFiles: ["./tests/setup.js"],
  silent: true,
  testTimeout: 30000,
  verbose: true,
  forceExit: true,
  transform: {},
};
