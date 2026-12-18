import ts from "typescript-eslint";
import vue from "eslint-plugin-vue";
import parser from "vue-eslint-parser";
export default [
  { ignores: ["dist/**", "release/**", ".mml-build/**", "data/**", "**/node_modules/**"] },
  {
    files: ["**/*.{js,mjs,ts,vue}"],
    languageOptions: { parser: ts.parser },
    plugins: { "@typescript-eslint": ts.plugin },
    rules: {
      "no-debugger": "error",
      "no-constant-condition": ["error", { checkLoops: false }],
      "no-unreachable": "error",
      "no-dupe-keys": "error",
      "no-unsafe-finally": "error",
      "no-duplicate-imports": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  ...vue.configs["flat/base"],
  {
    files: ["**/*.vue"],
    languageOptions: { parser, parserOptions: { parser: ts.parser } },
    rules: {
      "vue/no-dupe-keys": "error",
      "vue/no-parsing-error": "error",
      "vue/valid-v-for": "error",
      "vue/valid-v-model": "error",
    },
  },
];
