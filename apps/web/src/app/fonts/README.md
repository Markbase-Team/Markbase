# Fonts

The site's fonts, kept in the repo and loaded with `next/font/local`, so a
build never downloads them. `next/font/google` fetched them from Google on
every build that missed Vercel's cache, and a build failed whenever Google
did not answer.

Latin subset only, as `next/font/google` was asked for. From Fontsource 5.3.0
on npm; all four are under the SIL Open Font License 1.1.

| File | Font | Weights | Package |
|---|---|---|---|
| `dm-sans-latin-wght.woff2` | DM Sans (variable) | 100 to 1000 | `@fontsource-variable/dm-sans` |
| `manrope-latin-wght.woff2` | Manrope (variable) | 200 to 800 | `@fontsource-variable/manrope` |
| `geist-latin-wght.woff2` | Geist (variable) | 100 to 900 | `@fontsource-variable/geist` |
| `fragment-mono-latin-400.woff2` | Fragment Mono | 400 | `@fontsource/fragment-mono` |
