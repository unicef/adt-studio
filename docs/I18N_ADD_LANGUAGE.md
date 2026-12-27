# Adding a new UI language (Studio)

This project uses **Lingui v6** with `.po` catalog files for i18n.

### Locale codes (BCP-47)

Locale codes follow **BCP-47 language tags** (e.g. `fr`, `fr-CA`, `pt-BR`).

---

### 1) Add the locale to `src/i18n/locales.ts`

This is the **single source of truth** for all locale metadata. Edit `apps/studio/src/i18n/locales.ts` and add the new locale to these three exports:

```ts
// 1. Add to the LOCALES tuple
export const LOCALES = ["en", "pt-BR", "es", "fr"] as const

// 2. Add a flag emoji
export const LOCALE_FLAGS: Record<AppLocale, string> = {
  // ...existing entries...
  fr: "🇫🇷",
}

// 3. Add the full English name (used by the auto-translate script)
export const LOCALE_NAMES: Record<string, string> = {
  // ...existing entries...
  fr: "French",
}
```

Adding the code to `LOCALES` widens the `AppLocale` type, so every `Record<AppLocale, …>` table
below becomes a **compile error** until it has the new entry — `pnpm typecheck` lists them:

| File | What to add |
|------|-------------|
| `apps/studio/src/components/LocaleSwitcher.tsx` | `LOCALE_LABEL_MESSAGES` — the translated display label (``fr: msg`French` ``), shown in the top-bar and onboarding switcher |
| `apps/studio/src/components/app/screens/settings/options.ts` | `LOCALE_OPTIONS` — the Settings → Language row: code, translated name, and `native`, the language's own name (shown untranslated) |
| `apps/studio/src/components/app/quick-actions.ts` | `LOCALE_LABELS` — the language's own name, for the command palette |
| `apps/studio/src/components/app/screens/settings/flags.ts` | `LOCALE_FLAG_SRC` — the flag SVG (next step) |

One table is **not** type-checked: `beta-version-utils.ts`
(`apps/studio/src/components/updates/beta/`) maps the locale to a dayjs locale for release
dates. Import `dayjs/locale/<code>` there and add the mapping, or dates fall back to English.

> The `LOCALE_FLAGS` emoji above is the lightweight fallback. The redesigned
> Settings → Language picker renders **SVG flags** instead — add one in the next step.

---

### 2) Add a flag SVG for the Settings language picker

The redesigned **Settings → Language** picker renders SVG flags (not the `LOCALE_FLAGS` emoji). Add one per locale:

1. Drop a flag SVG into `apps/studio/src/assets/flags/` (named by region, e.g. `de.svg`). Prefer a set with a consistent `viewBox`/aspect ratio and corner treatment — the existing files are hand-picked and vary in size and detail, so standardize on one source (e.g. `flag-icons`) if you add or touch several.
2. Import it and map it by locale in `apps/studio/src/components/app/screens/settings/flags.ts`:

```ts
import deFlag from "@/assets/flags/de.svg"

export const LOCALE_FLAG_SRC: Record<AppLocale, string> = {
  // ...existing entries...
  de: deFlag,
}
```

`LOCALE_FLAG_SRC` is typed `Record<AppLocale, string>`, so a missing entry is a **compile error** — `pnpm typecheck` will catch it. The flag is decorative (`aria-hidden`); the locale label carries the meaning. Flags stand for countries, not languages, so pick the region that best fits the locale (e.g. `sq` → Kosovo `xk.svg`, `en` → US `us.svg`).

---

### 3) Also update `lingui.config.ts`

`lingui.config.ts` is read directly by the Lingui CLI and cannot import from `src/`, so it must be updated separately:

```ts
export default defineConfig({
  locales: ["en", "pt-BR", "es", "fr"],
  sourceLocale: "en",
  // ...
})
```

---

### 4) Generate the catalog file

Run the extract command to create the new `.po` file:

```bash
pnpm --filter @adt/studio extract
```

This generates `apps/studio/src/locales/fr.po` pre-populated with all existing message keys and empty `msgstr` entries.

If `en.po` still carries obsolete entries (lines starting with `#~`, left behind when a string
was removed from the code), run the extract with `--clean` instead. The new catalog never gets
those entries, and `compile --strict` then reports them as "Missing N translation(s)" for the new
locale even though no `msgstr` is empty:

```bash
pnpm --filter @adt/studio extract --clean   # also drops the obsolete entries from every catalog
```

---

### 5) Translate all messages

You can auto-fill all empty `msgstr` entries using the translate script:

```bash
OPENAI_API_KEY=<key> pnpm --filter @adt/studio translate:missing
```

This calls the OpenAI API and patches the `.po` files in place.

CI runs `extract --clean` before `compile --strict --verbose` to check active messages.
On pull requests, if compilation fails and Lingui finds empty active translations,
CI tries the translation script when `OPENAI_API_KEY` is available to the job.
CI compiles again before committing translations. If the key is unavailable or there
are no active gaps, check the original compiler output and fix the catalogs locally.

Alternatively, translate manually by editing `apps/studio/src/locales/<locale>.po` directly:

```po
#: src/components/Sidebar.tsx
msgid "Books"
msgstr "Livres"
```

CI enforces that **no `msgstr` entries are left empty** in non-English locales.

**Plurals.** English has two plural forms; many languages have more. Every ICU plural must
carry all the categories the language uses, or some numbers read wrongly. Ukrainian, for
example, needs `one`, `few`, `many` and `other`:

```po
msgid "{0, plural, one {# book} other {# books}}"
msgstr "{0, plural, one {# книга} few {# книги} many {# книг} other {# книги}}"
```

`pnpm --filter @adt/studio compile --strict` rejects invalid ICU syntax but does **not**
notice a missing category, so check the plural strings (`grep -c "plural," <locale>.po`) by hand
or with a script.

---

### 6) Load the catalog in `main.tsx`

Edit `apps/studio/src/main.tsx` to import and register the new locale:

```ts
import { messages as frMessages } from "./locales/fr.po"

// Add to i18n.load():
i18n.load({ en: enMessages, "pt-BR": ptBRMessages, es: esMessages, fr: frMessages })
```

> `LOCALES` and `AppLocale` are now re-exported from `main.tsx` via `src/i18n/locales.ts` — no change needed there.

---

### 7) Translate the provider settings texts

The field labels and help texts on **Settings → Providers** ("API key", "Base URL", each
provider's description) do not come from the Studio catalog: the API serves them, one string
per locale, from the provider manifests. Without this step they fall back to English.

1. Add the code to `SUPPORTED_PROVIDER_LOCALES` and to the `LocalizedText` schema in
   `packages/types/src/ai-provider.ts`.
2. `pnpm typecheck` then fails on every `LocalizedText` literal that lacks the new key: the shared
   labels in `packages/llm/src/providers/shared/i18n.ts`, the manifests under
   `packages/llm/src/providers/*/index.ts`, and the test fixtures that build a manifest. Add the
   translation to each.

---

### 8) Update the docs that list the locales

- `AGENTS.md`: the sentence `All user-visible text in apps/studio/ must be translated to all supported locales: …`, the rule naming the `.po` files that may not have empty entries, and the `### Available locales` list
- `CONTRIBUTING.md`: the locale list in the "user-visible string" paragraph

---

### 9) Verify

```bash
pnpm --filter @adt/studio extract            # Should produce no diff
pnpm --filter @adt/studio compile --strict   # No missing translations, valid ICU syntax
pnpm --filter @adt/studio lint               # lingui/no-unlocalized-strings must pass
pnpm typecheck                               # Strict TypeScript check
```

Then run the dev server and switch to the new locale in the UI:

```bash
pnpm dev
```

Open `http://localhost:5173?lang=fr` and confirm the UI renders in French.

---

### What this guide does not cover

Studio's interface language is separate from these, which keep their own translations:

- **The reader inside exported books** — `assets/adt/interface_translations/<lang>/interface_translations.json`,
  chosen by the *book's* language, not Studio's. Many of these catalogs trail `en`.
- **The access-code page of a shared book** — `apps/publish-service/src/gate-i18n.ts`, also in the book's language.
- **The desktop splash screen** — `apps/desktop/src/renderer/src/locales/` with its own `lingui.config.ts`
  and `SPLASH_LOCALES` (`apps/desktop/src/renderer/src/i18n.ts`).

---

### Locale routing

The Studio uses a `?lang=<locale>` query parameter for locale selection:

- Default (no param or `?lang=en`): English
- Other locales: `?lang=pt-BR`, `?lang=es`, `?lang=fr`, etc.

The router strips the `lang` param from the URL internally and re-appends it on navigation (see `main.tsx`).
