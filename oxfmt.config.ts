import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

// ultracite >=7.10 adds Tailwind class sorting to its oxfmt preset. Keep it
// off so the dependency bump doesn't reorder classes across the codebase.
const { sortTailwindcss: _sortTailwindcss, ...preset } = ultracite;

export default defineConfig({
  ...preset,
});
