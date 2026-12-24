import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

const config = [{ ignores: [".next/**", "public/**", "next-env.d.ts"] }, ...next, ...ts, { rules: { "@typescript-eslint/no-unused-vars": ["warn", { varsIgnorePattern: "^_", argsIgnorePattern: "^_" }] } }];
export default config;
