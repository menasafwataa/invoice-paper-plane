import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", ".output", ".vinxi"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  /**
   * **قائمة الاعتماديات مفروضة في شاشة الفاتورة** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): الميمو غلاف رقيق
   * حول حساب نقي، واللي ممكن يغلط فيه هو قائمة الاعتماديات — قاعدة lint ما بتتنسيش زي ما الذاكرة
   * بتتنسي. القاعدة كانت `warn` من `recommended`؛ هنا بقت `error` على الملف ده بس.
   */
  {
    files: ["src/routes/_authenticated/invoice.$id.tsx"],
    rules: { "react-hooks/exhaustive-deps": "error" },
  },
  eslintPluginPrettier,
);
